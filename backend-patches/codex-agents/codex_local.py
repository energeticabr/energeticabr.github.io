"""Outbound Windows executor coordination for authenticated Codex sessions."""

import hashlib
import hmac
import json
import sqlite3
import time
from contextlib import closing
from pathlib import Path

DATABASE = Path("/var/lib/energetica-whatsapp/codex/local.sqlite3")
WORKER_DIGEST = Path("/etc/energetica-codex/worker-token.sha256")
WORKSPACE = r"C:\Users\Bernardonotini\Documents\Codex"


def connect():
    db = sqlite3.connect(DATABASE, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("CREATE TABLE IF NOT EXISTS jobs (session_id TEXT PRIMARY KEY, environment_id TEXT, "
               "remote_url TEXT, activated REAL)")
    db.execute("CREATE TABLE IF NOT EXISTS device (id INTEGER PRIMARY KEY, heartbeat REAL)")
    db.execute("CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, path TEXT, data TEXT, "
               "created REAL, delivered INTEGER DEFAULT 0)")
    db.commit()
    return db


def available():
    with closing(connect()) as db:
        row = db.execute("SELECT heartbeat FROM device WHERE id=1").fetchone()
    return bool(row and time.time() - row["heartbeat"] < 45)


def activate(session):
    environment = session["environment"]
    if environment.get("type") != "self_hosted" or not environment.get("remote_url") or not environment.get("id"):
        raise ValueError("Ambiente Windows não confirmado.")
    with closing(connect()) as db, db:
        db.execute("INSERT INTO jobs VALUES(?,?,?,?) ON CONFLICT(session_id) DO UPDATE SET "
                   "environment_id=excluded.environment_id, remote_url=excluded.remote_url, activated=excluded.activated",
                   (session["id"], environment["id"], environment["remote_url"], time.time()))


def stage(files):
    """Make attachments available to the Windows worker before submitting input."""
    with closing(connect()) as db, db:
        for file in files:
            db.execute("INSERT OR IGNORE INTO files(id,path,data,created) VALUES(?,?,?,?)",
                       (file["id"], file["path"], file["data"], time.time()))


def delivered(files):
    if not files:
        return True
    with closing(connect()) as db:
        return all(db.execute("SELECT delivered FROM files WHERE id=?", (file["id"],)).fetchone()[0]
                   for file in files)


def wait_for_files(files, timeout=22):
    deadline = time.monotonic() + timeout
    while not delivered(files):
        if time.monotonic() >= deadline:
            return False
        time.sleep(0.5)
    return True


def poll(api, acknowledgments):
    with closing(connect()) as db, db:
        db.execute("INSERT INTO device VALUES(1,?) ON CONFLICT(id) DO UPDATE SET heartbeat=excluded.heartbeat",
                   (time.time(),))
        for file_id in acknowledgments:
            if isinstance(file_id, str) and len(file_id) <= 180:
                db.execute("UPDATE files SET delivered=1, data='' WHERE id=?", (file_id,))
        db.execute("DELETE FROM files WHERE delivered=1 AND created < ?", (time.time() - 86400,))
        pending = [dict(row) for row in db.execute(
            "SELECT id,path,data FROM files WHERE delivered=0 ORDER BY created LIMIT 5")]
        jobs = [dict(row) for row in db.execute("SELECT * FROM jobs ORDER BY activated")]
    # Retain the connection until the turn has settled. A background task can
    # complete even when the app is closed, and reconnect on its next message.
    running = []
    for job in jobs:
        try:
            if time.time() - job["activated"] > 20:
                session = api("GET", "/" + job["session_id"])
                if session.get("status") in ("idle", "failed", "budget_reached"):
                    with closing(connect()) as db, db:
                        db.execute("DELETE FROM jobs WHERE session_id=? AND activated=?",
                                   (job["session_id"], job["activated"]))
                    continue
        except Exception as error:
            if getattr(error, "status", 0) == 404:
                with closing(connect()) as db, db:
                    db.execute("DELETE FROM jobs WHERE session_id=? AND activated=?",
                               (job["session_id"], job["activated"]))
                continue
        running.append({"sessionId": job["session_id"], "environmentId": job["environment_id"],
                        "remoteUrl": job["remote_url"]})
    return {"jobs": running, "files": pending}


def process_worker(handler, api):
    try:
        scheme, _, token = handler.headers.get("Authorization", "").partition(" ")
        digest = hashlib.sha256(token.encode()).hexdigest()
        if scheme.casefold() != "bearer" or not hmac.compare_digest(
                digest, WORKER_DIGEST.read_text(encoding="ascii").strip()):
            return handler._send_json(401, {"error": "Credencial do computador inválida."})
        length = int(handler.headers.get("Content-Length", "0"))
        if not 0 < length <= 32768:
            return handler._send_json(400, {"error": "Consulta inválida."})
        body = json.loads(handler.rfile.read(length))
        acks = body.get("acknowledged", [])
        if not isinstance(acks, list) or len(acks) > 100:
            return handler._send_json(400, {"error": "Consulta inválida."})
        return handler._send_json(200, poll(api, acks))
    except (OSError, ValueError, sqlite3.Error):
        return handler._send_json(503, {"error": "Computador temporariamente indisponível."})
