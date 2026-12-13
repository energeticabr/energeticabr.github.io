"""Exercise stage pagination through the worker and its real chat poll adapter."""

from copy import deepcopy
import unittest

import test_workflow as fixtures
from channel_bridge import ChannelMessenger


FIELD = "etapa_lancamento"
NEXT = "option_next"
PREVIOUS = "option_previous:etapa_lancamento:"


class LaunchStagePaginationTests(unittest.TestCase):
    def setUp(self):
        self.h = fixtures.WorkflowTests()
        self.h.setUp()
        self.addCleanup(self.h.doCleanups)
        self.phone_number_id = "portal-admin"
        self.event_index = 0
        self.messenger = ChannelMessenger()
        self.h.sharepoint.options_by_key["fornecedor_lancamento"][0]["source_values"] = {
            "Id": 170, "CADASTRO": "FORNECEDOR TESTE", "FILIAL": "001 - OURO PRETO",
        }

    def reply(self, *, text="", reply_id=None, message_id=None):
        self.event_index += 1
        return self.h.engine.handle(fixtures.event(
            message_id or f"stage-pagination-{self.event_index}", "text", text=text,
            reply_id=reply_id, phone_number_id=self.phone_number_id,
        ))

    def start(self, count):
        self.h.sharepoint.options_by_key[FIELD] = [
            {"id": 100 + number, "title": f"{number:02d} - ETAPA", "value": f"{number:02d} - ETAPA"}
            for number in range(1, count + 1)
        ]
        for label in ("OPA", "SUPRIMENTOS", "EFETUAR LANÇAMENTO", "EFETUAR LANÇAMENTO"):
            self.reply(text=label)
        for reply_id in ("choice:pedido_lancamento:1", "choice:tipo_lancamento:1",
                         "launch_paid_today", "choice:fornecedor_lancamento:170"):
            self.reply(reply_id=reply_id)
        confirm = next(action["id"] for action in self.h.messenger.sent[-1]["actions"]
                       if action["id"].startswith("single_order_supplier_yes:"))
        self.reply(reply_id=confirm)
        self.h.engine.messenger = self.messenger
        self.assertEqual(self.reply(reply_id="choice:filial_lancamento:180")["field"], FIELD)

    def poll(self):
        return next(message for message in reversed(self.messenger.messages) if message["type"] == "poll")

    def choices(self):
        return [option["reply"] for option in self.poll()["options"] if option["reply"].startswith(f"choice:{FIELD}:")]

    def control(self, prefix):
        return next((option for option in self.poll()["options"] if option["reply"].startswith(prefix)), None)

    def state(self):
        return next(state for state, _ in self.h.state.values.values() if state.get("flow") == "launch")

    def test_second_page_returns_to_exact_first_page_and_can_select_a_stage(self):
        self.start(24)
        first = self.poll()
        first_choices = self.choices()
        self.assertIsNone(self.control(PREVIOUS))
        self.assertEqual(self.reply(reply_id=self.control(NEXT)["reply"])["status"], "next_option_page")
        previous = self.control(PREVIOUS)
        self.assertIn("VER AS OPÇÕES ANTERIORES", previous["label"])
        self.assertEqual(self.poll()["question"], first["question"])
        self.assertFalse(set(first_choices) & set(self.choices()))
        self.assertIsNone(self.control(NEXT))
        before = deepcopy(self.state())
        self.assertEqual(self.reply(reply_id=previous["reply"], message_id="back")["status"], "previous_option_page")
        self.assertEqual(self.poll(), first)
        self.assertEqual(self.reply(reply_id=previous["reply"], message_id="back")["status"], "duplicate")
        self.assertEqual(self.reply(reply_id=previous["reply"])["status"], "stale_option_page")
        for key in ("step_index", "fields", "navigation_history"):
            self.assertEqual(self.state().get(key), before.get(key))
        self.assertEqual(self.reply(reply_id=first_choices[0])["field"], "conta_lancamento")
        self.assertIn("ETAPA", self.state()["fields"])

    def test_intermediate_pages_keep_both_controls_and_every_option(self):
        self.start(42)
        pages = [self.choices()]
        while self.control(NEXT):
            self.assertEqual(self.reply(reply_id=NEXT)["status"], "next_option_page")
            self.assertLessEqual(len(self.poll()["options"]), 20)
            pages.append(self.choices())
        self.assertEqual(len(pages), 3)
        self.assertEqual(len({choice for page in pages for choice in page}), 42)
        for choices in reversed(pages[:-1]):
            self.assertEqual(self.reply(reply_id=self.control(PREVIOUS)["reply"])["status"], "previous_option_page")
            self.assertEqual(self.choices(), choices)
            self.assertIsNotNone(self.control(NEXT))
        self.assertIsNone(self.control(PREVIOUS))

    def test_previous_handles_saved_pages_and_search_restarts_the_list(self):
        self.start(24)
        first_choices = self.choices()
        self.reply(reply_id=NEXT)
        key = self.state()["key"]
        state, etag = self.h.state.load(key)
        state["option_pagination"].pop("previous_offsets")
        self.h.state.save(key, state, etag)
        previous = self.control(PREVIOUS)["reply"]
        self.assertEqual(self.reply(reply_id=previous)["status"], "previous_option_page")
        self.assertEqual(self.choices(), first_choices)
        self.reply(reply_id=NEXT)
        self.assertEqual(self.reply(text="24 - ETAPA", reply_id="filter_query")["status"], "filtered_options")
        self.assertEqual(len(self.choices()), 1)
        self.assertIsNone(self.control(PREVIOUS))
        self.assertEqual(self.reply(reply_id=previous)["status"], "stale_option_page")
        self.reply(reply_id="filter_clear")
        self.assertEqual(self.choices(), first_choices)

    def test_other_channel_keeps_its_existing_forward_pagination(self):
        self.phone_number_id = "business-phone-id"
        self.start(24)
        self.assertEqual(self.reply(reply_id=NEXT)["status"], "next_option_page")
        self.assertIsNone(self.control(PREVIOUS))


if __name__ == "__main__":
    unittest.main()
