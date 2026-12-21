from base64 import b64encode, b64decode
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from io import BytesIO

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from pypdf import PdfReader

import payslip_authenticity_proof as proof


class Store:
    def __init__(self):
        self.key = Ed25519PrivateKey.generate()

    def _seal(self, payload):
        pub = self.key.public_key().public_bytes_raw()
        return {'algorithm': 'Ed25519', 'keyId': hashlib.sha256(pub).hexdigest(),
                'signature': b64encode(self.key.sign(self.canonical(payload))).decode(), 'publicKey': b64encode(pub).decode()}

    @staticmethod
    def canonical(value):
        return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()

    def _signed(self, value):
        return {**value, 'seal': self._seal(value)}

    def _check_seal(self, value):
        self.key.public_key().verify(b64decode(value['seal']['signature']), self.canonical({k: v for k, v in value.items() if k != 'seal'}))


class SharePoint:
    def __init__(self):
        self.files = {}
        self.fail = True

    def ensure_attachment(self, record_id, name, content, mime, target):
        assert record_id == '80' and target == 'HOLERITE'
        if name.endswith('.json') and self.fail:
            raise OSError('transient failure')
        self.files.setdefault(name, content)

    def get_item_attachments(self, record_id, target):
        return [{'filename': name, 'content': content} for name, content in self.files.items()]


def fixture():
    return {'version': 1, 'type': 'energetica-whatsapp-payslip-authenticity', 'payslipId': '80',
            'signerName': 'Colaborador de teste', 'recipientPhone': '+5531999999999', 'sentFileName': 'Holerite-80-assinado.pdf',
            'payslipSha256': 'a' * 64, 'documentMessageId': '3EB0TESTDOC',
            'question': {'id': '3EB0TESTQUESTION', 'sentAt': 1797865200, 'text': proof.QUESTION, 'notice': proof.NOTICE},
            'response': {'id': 'TESTRESPONSE', 'at': 1797865250, 'text': 'Sim', 'originalPayloadAvailable': True}}


class Tests(unittest.TestCase):
    def test_pdf_and_detached_seal(self):
        store = Store()
        claims = fixture()
        pdf, sealed = proof.prepare_proof(claims, store)
        reader = PdfReader(BytesIO(pdf))
        self.assertEqual(len(reader.pages), 1)
        self.assertIn('Colaborador de teste', reader.pages[0].extract_text())
        self.assertIn('Ed25519', reader.pages[0].extract_text())
        self.assertEqual(proof.validate_proof(pdf, sealed, store, claims['question']['id']), claims)
        with self.assertRaises(ValueError):
            proof.validate_proof(pdf + b'corrupted', sealed, store, claims['question']['id'])

    def test_retry_and_conflicting_attachment(self):
        claims = fixture()
        row = {'question_id': claims['question']['id'], 'completion_id': 'payslip-80-' + 'a' * 64, 'vote_id': claims['response']['id']}
        with tempfile.TemporaryDirectory() as folder, patch.object(proof, 'claims_for', return_value=claims):
            sharepoint, store = SharePoint(), Store()
            root = Path(folder)
            with self.assertRaises(OSError):
                proof.archive(row, root, store, sharepoint)
            self.assertEqual(len(sharepoint.files), 1)
            sharepoint.fail = False
            pdf_name = next(iter(sharepoint.files))
            original = sharepoint.files[pdf_name]
            sharepoint.files[pdf_name] = b'wrong bytes'
            with self.assertRaises(ValueError):
                proof.archive(row, root, store, sharepoint)
            self.assertFalse((root / row['question_id'] / 'complete').exists())
            sharepoint.files[pdf_name] = original
            self.assertTrue(proof.archive(row, root, store, sharepoint))
            self.assertFalse(proof.archive(row, root, store, sharepoint))
            self.assertEqual(len(sharepoint.files), 2)


if __name__ == '__main__':
    unittest.main()
