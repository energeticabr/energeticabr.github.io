import unittest
from decimal import Decimal

from mcp_launch_activity import read_activity
from patch_backend import patch_bridge


ME = {"Id": 3, "Title": "Bernardo", "EMail": "bernardo@example.com"}
OTHER = {"Id": 4, "Title": "Outro", "EMail": "outro@example.com"}
APP = {"Id": 10, "Title": "SharePoint App", "EMail": None}
DATE = "2026-12-22"


def row(id_, created, modified, author, editor, amount=10):
    return {"Id": id_, "Created": created, "Modified": modified, "Author": author,
            "Editor": editor, "FORNECEDOR": "Fornecedor", "PRODUTO": "Produto", "VALOR UNITÁRIO": amount}


class Gallery:
    def __init__(self, created, modified):
        self.created = created
        self.modified = modified
        self.calls = []

    def _projection(self, name, fields):
        assert name == "LANCAMENTOS"
        return {field: {"ID": "Id", "Criado": "Created", "Modificado": "Modified"}.get(field, field) for field in fields}

    def _list_endpoint(self, name):
        return "web/lists/GetByTitle('LANCAMENTOS')"

    def _pages(self, path, params):
        self.calls.append((path, params))
        return iter(self.created if params["$filter"].startswith("Created") else self.modified)

    def _amount(self, fields):
        return Decimal(str(fields.get("VALOR UNITÁRIO") or 0))


class ActivityTests(unittest.TestCase):
    def test_today_for_authenticated_user(self):
        current = row(1, "2026-12-22T10:39:45Z", "2026-12-22T10:49:12Z", APP, ME, "20533.33")
        older = row(2, "2026-12-19T10:00:00Z", "2026-12-22T10:40:45Z", APP, ME)
        personal = row(3, "2026-12-22T03:00:00Z", "2026-12-23T03:00:00Z", ME, OTHER)
        unknown = row(4, "2026-12-22T10:00:00Z", "2026-12-22T10:00:00Z", APP, OTHER)
        unrelated = row(5, "2026-12-22T10:00:00Z", "2026-12-22T11:00:00Z", OTHER, OTHER)
        outside = row(6, "2026-12-22T02:59:59Z", "2026-12-22T02:59:59Z", ME, ME)
        gallery = Gallery([current, personal, unknown, unrelated, outside], [older, current, unknown, unrelated])
        data = read_activity(gallery, {"email": ME["EMail"]}, {"date": DATE})
        self.assertEqual([r["id"] for r in data["criados"]["registros"]], ["1", "3"])
        self.assertEqual(data["criados"]["valor_total"], 20543.33)
        self.assertEqual(data["criados"]["registros"][0]["atribuicao"], "criado_pelo_aplicativo_e_editado_pelo_usuario")
        self.assertEqual(data["criados"]["registros"][0]["criado_em"], "2026-12-22T07:39:45-03:00")
        self.assertEqual(data["editados"]["registros"][0]["id"], "2")
        self.assertEqual(data["criados_sem_autoria_confirmada"]["registros"][0]["id"], "4")
        self.assertEqual(len(gallery.calls), 2)
        for _, params in gallery.calls:
            self.assertIn("datetime'2026-12-22T03:00:00Z'", params["$filter"])
            self.assertIn("datetime'2026-12-23T03:00:00Z'", params["$filter"])
            self.assertIn("Author/EMail", params["$select"])
            self.assertEqual(params["$expand"], "Author,Editor")

    def test_all_users_pagination_and_no_duplicate(self):
        records = [row(i, "2026-12-22T10:00:00Z", "2026-12-22T10:00:00Z", OTHER, OTHER) for i in range(1, 62)]
        data = read_activity(Gallery(records, records), {"email": ME["EMail"]}, {"date": DATE, "allUsers": True, "page": 2})
        self.assertEqual(data["criados"]["quantidade"], 61)
        self.assertEqual(data["criados"]["paginas"], 2)
        self.assertEqual(len(data["criados"]["registros"]), 11)
        self.assertEqual(data["editados"]["quantidade"], 0)

    def test_invalid_parameters_never_query(self):
        gallery = Gallery([], [])
        for payload in ({"date": "foo"}, {"date": "20261222"}, {"date": DATE, "page": True}, {"date": DATE, "user": "nome"}, {"date": DATE, "allUsers": True, "user": ME["EMail"]}, {"date": DATE, "list": "other"}):
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                read_activity(gallery, {"email": ME["EMail"]}, payload)
        self.assertEqual(gallery.calls, [])

    def test_bridge_patch_adds_only_one_read_route(self):
        source = b'''def portal(operation, payload, identity):\n    if operation not in {\n            "snapshot", "detail", "schema", "update", "delete", "payment", "measurement",\n            "attachment", "attachment_add", "attachment_delete", "signature",\n    }:\n        return\n    if True:\n        with lock:\n            result = LaunchGalleryService(self.engine).handle(operation, payload)\n            return result\n'''
        result = patch_bridge(source)
        self.assertIn(b'if operation == "activity":', result)
        self.assertIn(b'result = service.handle(operation, payload)', result)
        self.assertIn(b'with lock:', result)
        with self.assertRaises(RuntimeError):
            patch_bridge(result)


if __name__ == "__main__":
    unittest.main()
