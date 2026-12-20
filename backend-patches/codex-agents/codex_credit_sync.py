"""Calculate the remaining subscription credit from recorded organization spend."""

from datetime import date, datetime, timezone
from decimal import Decimal
import grp
import json
import os
from pathlib import Path
import tempfile
from urllib.parse import urlencode
from urllib.request import Request, urlopen

KEY = Path("/etc/energetica-codex/costs-api.key")
OUTPUT = Path("/var/lib/energetica-whatsapp/codex/credit.json")
FIRST_START = date(2026, 12, 20)
FIRST_END = date(2027, 1, 2)
FIRST_GRANT = Decimal("42")
MONTHLY_GRANT = Decimal("100")


def next_month(day):
    return date(day.year + (day.month == 12), 1 if day.month == 12 else day.month + 1, day.day)


def period(today):
    if today < FIRST_END:
        return FIRST_START, FIRST_END, FIRST_GRANT
    start = date(today.year, today.month, 2)
    if today.day < 2:
        start = date(today.year - (today.month == 1), 12 if today.month == 1 else today.month - 1, 2)
    return start, next_month(start), MONTHLY_GRANT


def timestamp(day):
    return int(datetime.combine(day, datetime.min.time(), tzinfo=timezone.utc).timestamp())


def query_costs(start, key):
    # The costs endpoint publishes the current, still-open UTC daily bucket
    # only when no partial-day upper bound is supplied.
    parameters = {"start_time": timestamp(start), "limit": 31}
    total = Decimal("0")
    seen = set()
    while True:
        request = Request("https://api.openai.com/v1/organization/costs?" + urlencode(parameters),
                          headers={"Authorization": "Bearer " + key, "Accept": "application/json"})
        with urlopen(request, timeout=20) as response:
            page = json.load(response, parse_float=Decimal)
        for bucket in page["data"]:
            for result in bucket["results"]:
                amount = result["amount"]
                if amount["currency"] != "usd":
                    raise ValueError("Unexpected currency in API costs")
                total += Decimal(amount["value"])
        if not page.get("has_more"):
            return total
        cursor = page.get("next_page")
        if not cursor or cursor in seen:
            raise ValueError("Invalid cost pagination")
        seen.add(cursor)
        parameters["page"] = cursor


def sync(now=None):
    now = now or datetime.now(timezone.utc)
    start, end, grant = period(now.date())
    spent = query_costs(start, KEY.read_text(encoding="ascii").strip())
    result = {"balance": float(max(Decimal(0), grant - spent)), "spent": float(spent),
              "grant": float(grant), "expiresAt": end.isoformat(), "updatedAt": now.isoformat(),
              "estimated": True}
    group = grp.getgrnam("energetica-whatsapp").gr_gid
    fd, filename = tempfile.mkstemp(prefix=".credit-", dir=OUTPUT.parent)
    try:
        with os.fdopen(fd, "w") as destination:
            json.dump(result, destination)
            destination.flush()
            os.fsync(destination.fileno())
        os.chown(filename, 0, group)
        os.chmod(filename, 0o640)
        os.replace(filename, OUTPUT)
    finally:
        if os.path.exists(filename):
            os.unlink(filename)
    print("Saldo estimado sincronizado")


if __name__ == "__main__":
    sync()
