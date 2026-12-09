import test from "node:test";
import assert from "node:assert/strict";

import { createConversationStore } from "../src/chat/conversation-store.js";

test("nome do signatário acompanha o documento no snapshot e na atualização da bandeja", () => {
  const store = createConversationStore();
  const document = { id: "rhid", fileName: "ponto.pdf", mediaUrl: "/ponto", signerName: "CLEITON CESAR NONATO" };
  store.ingestRemoteMessages([], { attachments: [document] });
  assert.equal(store.getState().attachments[0].signerName, document.signerName);
  store.syncAttachments([{ ...document, signerName: "OUTRO FORNECEDOR" }]);
  assert.equal(store.getState().attachments[0].signerName, "OUTRO FORNECEDOR");
});

const editResponse = (value = "Texto anterior\ncom acentuação") => ({
  messages: [{ type: "text", text: "Altere a descrição" }],
  results: [{ status: "awaiting_field", field: "descricao", inputPrefill: { field: "descricao", value } }],
});

test("editar campo preenche caixa sem enviar o valor automaticamente", () => {
  const store = createConversationStore();
  const operation = store.beginText("Editar descrição");
  assert.equal(store.confirmText(operation, editResponse()), true);
  assert.equal(store.getState().draft, "Texto anterior\ncom acentuação");
  assert.equal(store.getState().messages.filter(item => item.role === "user").length, 1);
  assert.equal(store.getState().activeText, null);
  store.setDraft("Texto alterado");
  assert.equal(store.beginText().text, "Texto alterado");
});

test("prefill não substitui digitação nova nem texto não enviado", () => {
  for (const when of ["before", "after", "cleared"]) {
    const store = createConversationStore();
    if (when === "before") store.setDraft("Não enviado");
    const operation = store.beginText("Editar");
    if (when === "after") store.setDraft("Não enviado");
    if (when === "cleared") store.setDraft("");
    store.confirmText(operation, editResponse());
    assert.equal(store.getState().draft, when === "cleared" ? "" : "Não enviado");
  }
});

test("prefill ignora respostas obsoletas, campos diferentes e menu", () => {
  const store = createConversationStore();
  const operation = store.beginText("Editar");
  store.clearSession();
  assert.equal(store.confirmText(operation, editResponse()), false);
  assert.equal(store.getState().draft, "");
  for (const response of [
    { ...editResponse(), resetConversation: true },
    { ...editResponse(), readOnlySummary: true },
    { ...editResponse(), results: [{ ...editResponse().results[0], field: "outro" }] },
  ]) {
    store.confirmText(store.beginText("Editar"), response);
    assert.equal(store.getState().draft, "");
  }
});

test("edição digitada como comando troca comando pelo valor atual", () => {
  const store = createConversationStore();
  store.setDraft("Editar descrição");
  store.confirmText(store.beginText(), editResponse("0"));
  assert.equal(store.getState().draft, "0");
});

test("snapshot do fluxo conserva zero como dado preenchido", () => {
  const store = createConversationStore();
  store.ingestRemoteMessages([{ type: "poll", question: "QUAL O FRETE?", options: [] }], {
    activeFlow: { id: "launch", title: "EFETUAR LANÇAMENTO", rows: [{ label: "FRETE", value: 0 }] },
  });

  assert.equal(store.getState().activeFlow.rows[0].value, "0");
});

test("falha de mensagem preserva o rascunho e não cria mensagem confirmada", () => {
  const store = createConversationStore({ randomUUID: () => "text-op" });
  store.setDraft("Criar diário");

  const operation = store.beginText();
  store.failText(operation, new Error("offline"));

  assert.equal(store.getState().draft, "Criar diário");
  assert.equal(store.getState().messages.length, 0);
  assert.equal(store.getState().error, "offline");
});

test("confirmação de texto inclui usuário e resposta da VM", () => {
  const store = createConversationStore({ randomUUID: () => "text-op" });
  store.setDraft("Criar diário");

  const operation = store.beginText();
  store.confirmText(operation, {
    status: "processed",
    messages: [{ type: "text", text: "Qual é a data?" }],
  });

  assert.equal(store.getState().draft, "");
  assert.deepEqual(store.getState().messages.map(message => [message.role, message.text]), [
    ["user", "Criar diário"],
    ["assistant", "Qual é a data?"],
  ]);
});

test("filtro automático preserva o texto e não cria balão do usuário", () => {
  const store = createConversationStore({ randomUUID: () => "filter-op" });
  store.ingestRemoteMessages([{
    type: "poll",
    question: "QUAL O PRODUTO?",
    databaseFilter: true,
    databaseFilterKey: "produto",
    options: [{ id: "3", label: "ARGAMASSA" }],
  }]);
  store.setDraft("are");

  const operation = store.beginText("are", { silent: true, preserveDraft: true });
  store.confirmText(operation, {
    messages: [{
      type: "poll",
      question: "QUAL O PRODUTO?",
      databaseFilter: true,
      databaseFilterKey: "produto",
      options: [{ id: "5", label: "AREIA MÉDIA" }],
    }],
  });

  assert.equal(store.getState().draft, "are");
  assert.equal(store.getState().messages.filter(message => message.role === "user").length, 0);
  assert.equal(store.getState().messages.at(-1).options[0].label, "AREIA MÉDIA");
});

test("resposta antiga não apaga rascunho digitado depois do envio", () => {
  const store = createConversationStore({ randomUUID: () => "text-op" });
  store.setDraft("Primeiro texto");
  const operation = store.beginText();
  store.setDraft("Próximo texto");

  store.confirmText(operation, { status: "processed", messages: [] });

  assert.equal(store.getState().draft, "Próximo texto");
  assert.equal(store.getState().messages[0].text, "Primeiro texto");
});

test("falha de upload remove o arquivo da bandeja e mantém o erro notificado", () => {
  let next = 0;
  const store = createConversationStore({ randomUUID: () => `id-${++next}` });
  const first = { name: "a.jpg", size: 2, type: "image/jpeg" };
  const second = { name: "b.pdf", size: 3, type: "application/pdf" };
  store.queueFiles([first, second]);

  const firstItem = store.getState().pendingFiles[0];
  const secondItem = store.getState().pendingFiles[1];
  store.confirmFile(store.beginFile(firstItem.id), { status: "processed", messages: [] });
  store.failFile(store.beginFile(secondItem.id), new Error("timeout"));

  assert.deepEqual(store.getState().pendingFiles, []);
  assert.equal(store.getState().messages[0].fileName, "a.jpg");
  assert.match(store.getState().error, /b\.pdf não foi enviado e foi removido da lista/);
});

test("reset confirmado limpa conversa mas preserva anexos pendentes", () => {
  let next = 0;
  const store = createConversationStore({ randomUUID: () => `id-${++next}` });
  store.ingestRemoteMessages([{ type: "text", text: "Antiga" }]);
  store.queueFiles([{ name: "rascunho.pdf", size: 3, type: "application/pdf" }]);

  store.ingestRemoteMessages(
    [{ type: "poll", question: "Continuar?", options: [{ id: "yes", label: "Sim" }] }],
    { resetConversation: true },
  );

  assert.equal(store.getState().messages.length, 1);
  assert.equal(store.getState().messages[0].type, "poll");
  assert.equal(store.getState().pendingFiles.length, 1);
});

test("abandono do diário preserva anexos novos antes de mostrar o menu", () => {
  const store = createConversationStore();
  const attachment = {
    id: "diary-photo",
    fileName: "foto.jpg",
    mimeType: "image/jpeg",
    size: 12,
    mediaUrl: "/api/portal-media/diary-photo",
  };
  store.ingestRemoteMessages([{ type: "text", text: "Pergunta do diário" }], {
    activeFlow: { id: "construction_diary_fill", title: "DIÁRIO DE OBRAS" },
    attachments: [attachment],
  });
  store.ingestRemoteMessages([{ type: "text", text: "DIÁRIO DE OBRAS ABANDONADO." }], {
    status: "construction_diary_abandoned",
    resetConversation: true,
    attachments: [],
  });
  assert.deepEqual(store.getState().attachments, [attachment]);
});

test("deduplica itens importados pelo identificador estável da caixa compartilhada", () => {
  const store = createConversationStore({ randomUUID: () => "local" });
  const shared = { id: "share-1", name: "nota.pdf", size: 4, type: "application/pdf" };

  store.replaceImportedFiles([shared]);
  store.replaceImportedFiles([shared]);

  assert.equal(store.getState().pendingFiles.length, 1);
  assert.equal(store.getState().pendingFiles[0].sourceId, "share-1");
});

test("preserva campos estruturados de texto, enquete, imagem e documento", () => {
  const store = createConversationStore();
  store.ingestRemoteMessages([
    { type: "text", text: "Mensagem" },
    { type: "poll", question: "Escolha", options: [{ id: "1", label: "Um" }] },
    { type: "image", mediaUrl: "/api/portal-media/img", fileName: "foto.jpg" },
    { type: "document", mediaUrl: "/api/portal-media/pdf", fileName: "ata.pdf" },
  ]);

  assert.deepEqual(store.getState().messages.map(message => message.type), [
    "text", "poll", "image", "document",
  ]);
  assert.equal(store.getState().messages[1].options[0].label, "Um");
  assert.equal(store.getState().messages[3].fileName, "ata.pdf");
});

test("notifica assinantes com snapshots congelados", () => {
  const store = createConversationStore();
  const snapshots = [];
  const unsubscribe = store.subscribe(state => snapshots.push(state));

  store.setDraft("Oi");
  unsubscribe();
  store.setDraft("Tchau");

  assert.equal(snapshots.length, 1);
  assert.equal(Object.isFrozen(snapshots[0]), true);
  assert.equal(Object.isFrozen(snapshots[0].messages), true);
});

test("etapa atual substitui a conversa por todo o novo lote somente após confirmar", () => {
  const store = createConversationStore({ historyMode: "current-step" });
  store.ingestRemoteMessages([{ type: "text", text: "Qual é a filial?" }]);
  store.setDraft("Ouro Preto");
  const operation = store.beginText();
  assert.equal(store.getState().messages[0].text, "Qual é a filial?");

  store.confirmText(operation, { messages: [
    { type: "text", text: "Filial selecionada." },
    { id: "resumo", type: "document", fileName: "resumo.pdf", mediaUrl: "/api/portal-media/resumo" },
    { type: "poll", question: "Qual é a data?", options: [{ id: "today", label: "Hoje" }] },
  ] });
  assert.deepEqual(store.getState().messages.map(message => message.type), ["text", "document", "poll"]);
  assert.ok(store.getState().messages.every(message => message.role === "assistant"));
  assert.equal(store.getState().messages[1].id, "resumo");
  assert.equal(store.getState().draft, "");

  store.confirmText(store.beginText("Hoje"), { messages: [{ type: "text", text: "Descreva as atividades." }] });
  assert.deepEqual(store.getState().messages.map(message => message.text), ["Descreva as atividades."]);
});

test("etapa atual preserva pergunta e rascunho após falha e protege o texto digitado durante envio", () => {
  const store = createConversationStore({ historyMode: "current-step" });
  store.ingestRemoteMessages([{ type: "text", text: "Qual é a filial?" }]);
  store.setDraft("Ouro Preto");
  store.failText(store.beginText(), new Error("offline"));
  assert.equal(store.getState().messages[0].text, "Qual é a filial?");
  assert.equal(store.getState().draft, "Ouro Preto");

  const retry = store.beginText();
  store.setDraft("rascunho da próxima resposta");
  store.confirmText(retry, { messages: [{ type: "text", text: "Qual é a data?" }] });
  assert.equal(store.getState().draft, "rascunho da próxima resposta");
  assert.deepEqual(store.getState().messages.map(message => message.text), ["Qual é a data?"]);
});

test("etapa atual troca a pergunta após upload confirmado e remove anexos que falharam", () => {
  const store = createConversationStore({ historyMode: "current-step" });
  store.ingestRemoteMessages([{ type: "text", text: "Envie as fotos." }]);
  store.queueFiles([{ name: "a.jpg" }, { name: "b.jpg" }]);
  const [first, second] = store.getState().pendingFiles;
  store.confirmFile(store.beginFile(first.id), { messages: [{ type: "text", text: "Deseja adicionar mais anexos?" }] });
  store.failFile(store.beginFile(second.id), new Error("falhou b"));
  assert.deepEqual(store.getState().messages.map(message => message.text), ["Deseja adicionar mais anexos?"]);
  assert.deepEqual(store.getState().pendingFiles, []);
  assert.match(store.getState().error, /b\.jpg não foi enviado e foi removido da lista/);
});

test("retomada não duplica a etapa e confirmação vazia mantém a pergunta até reset explícito", () => {
  const store = createConversationStore({ historyMode: "current-step" });
  store.ingestRemoteMessages([{ type: "text", text: "Pergunta anterior" }]);
  store.ingestRemoteMessages([{ type: "text", text: "Pergunta atual" }]);
  store.setDraft("Resposta");
  store.confirmText(store.beginText(), { messages: [] });
  assert.equal(store.getState().draft, "");
  assert.deepEqual(store.getState().messages.map(message => message.text), ["Pergunta atual"]);
  store.queueFiles([{ name: "a.jpg" }, { name: "b.jpg" }]);
  store.confirmFile(store.beginFile(store.getState().pendingFiles[0].id), { messages: [] });
  assert.deepEqual(store.getState().messages.map(message => message.text), ["Pergunta atual"]);
  assert.equal(store.getState().pendingFiles.length, 1);
  store.ingestRemoteMessages([], { resetConversation: true });
  assert.equal(store.getState().messages.length, 0);
  assert.equal(store.getState().pendingFiles.length, 1);
});

test("anexo confirmado continua selecionável quando a pergunta muda", () => {
  const store = createConversationStore({ historyMode: "current-step" });
  const file = new File(["foto"], "obra.jpg", { type: "image/jpeg" });
  store.queueFiles([file]);
  const [item] = store.getState().pendingFiles;
  assert.deepEqual(store.getState().attachments || [], []);
  store.confirmFile(store.beginFile(item.id), { messages: [{ type: "text", text: "Continuar?" }] });
  store.confirmText(store.beginText("Sim"), { messages: [{ type: "text", text: "Qual é a data?" }] });
  assert.equal(store.getState().attachments?.length, 1);
  assert.equal(store.getState().attachments[0].id, item.id);
  assert.equal(store.getState().attachments[0].file, file);
  assert.deepEqual(store.getState().messages.map(message => message.text), ["Qual é a data?"]);
});

test("snapshot da VM substitui anexos sem apagar pergunta, rascunho ou arquivo pendente", () => {
  const store = createConversationStore({ historyMode: "current-step" });
  store.ingestRemoteMessages([{ type: "text", text: "Pergunta atual" }]);
  store.setDraft("Não perder");
  store.queueFiles([new File(["pdf"], "pendente.pdf")]);
  assert.equal(typeof store.syncAttachments, "function");
  store.syncAttachments([{ id: "vm-1", fileName: "pelo-atalho.pdf", mimeType: "application/pdf", size: 9, mediaUrl: "/api/portal-media/a" }]);
  assert.equal(store.getState().attachments[0].fileName, "pelo-atalho.pdf");
  assert.equal(Object.isFrozen(store.getState().attachments[0]), true);
  store.syncAttachments([{ id: "vm-1", fileName: "pelo-atalho.pdf", size: 9, mediaUrl: "/api/portal-media/b" }]);
  assert.equal(store.getState().attachments.length, 1);
  assert.equal(store.getState().attachments[0].mediaUrl, "/api/portal-media/b");
  assert.equal(store.getState().draft, "Não perder");
  assert.equal(store.getState().pendingFiles.length, 1);
  assert.equal(store.getState().messages[0].text, "Pergunta atual");
  store.syncAttachments([]);
  assert.deepEqual(store.getState().attachments, []);
});

test("preserva o estado de posicionamento da assinatura no fluxo ativo", () => {
  const store = createConversationStore();
  store.ingestRemoteMessages([], {
    activeFlow: {
      id: "document_signing",
      title: "ASSINAR DOCUMENTOS",
      documentSigningPlacement: {
        stage: "document_signing_waiting_position",
        scope: "final",
      },
    },
  });
  assert.deepEqual(store.getState().activeFlow.documentSigningPlacement, {
    stage: "document_signing_waiting_position",
    scope: "final",
  });
});

test("preserva snapshot EPI resumível no fluxo ativo", () => {
  const store = createConversationStore();
  store.ingestRemoteMessages([], {
    activeFlow: {
      id: "document_signing",
      title: "ASSINAR DOCUMENTOS",
      epiDelivery: {
        stage: "document_signing_epi_quantity",
        pendingProduct: { description: "CAPACETE", unit: "UN" },
        items: [{ description: "BOTINA", quantity: 2, unit: "PAR" }],
      },
    },
  });

  assert.deepEqual(store.getState().activeFlow.epiDelivery, {
    stage: "document_signing_epi_quantity",
    pendingProduct: { description: "CAPACETE", unit: "UN" },
    items: [{ description: "BOTINA", quantity: "2", unit: "PAR" }],
  });
  assert.equal(Object.isFrozen(store.getState().activeFlow.epiDelivery.items), true);
  assert.equal(Object.isFrozen(store.getState().activeFlow.epiDelivery.items[0]), true);
});

test("mantém a assinatura vinculada ao PDF ao sair da escolha do local", () => {
  const store = createConversationStore();
  store.ingestRemoteMessages([], {
    activeFlow: {
      id: "document_signing",
      title: "ASSINAR DOCUMENTOS",
      documentSigningPlacement: {
        stage: "document_signing_position_exit_choice",
        signature: { fileName: "assinatura-desenhada.png" },
      },
    },
  });

  store.syncAttachments([
    { id: "pdf-1", fileName: "comprovante.pdf", mimeType: "application/pdf", size: 10, mediaUrl: "/pdf" },
    { id: "signature-1", fileName: "assinatura-desenhada.png", mimeType: "image/png", size: 20, mediaUrl: "/signature" },
  ]);

  assert.deepEqual(store.getState().attachments.map(item => item.fileName), ["comprovante.pdf"]);
});

test("não vincula fontes homônimas ambíguas ao posicionamento da assinatura", () => {
  const store = createConversationStore();
  store.ingestRemoteMessages([], {
    activeFlow: {
      id: "document_signing",
      title: "ASSINAR DOCUMENTOS",
      documentSigningPlacement: {
        stage: "document_signing_waiting_position",
        document: { fileName: "comprovante.pdf" },
        signature: { fileName: "assinatura.png" },
      },
    },
    attachments: [
      { id: "pdf-antigo", fileName: "comprovante.pdf", mimeType: "application/pdf", mediaUrl: "/pdf-antigo" },
      { id: "pdf-atual", fileName: "comprovante.pdf", mimeType: "application/pdf", mediaUrl: "/pdf-atual" },
      { id: "assinatura-antiga", fileName: "assinatura.png", mimeType: "image/png", mediaUrl: "/assinatura-antiga" },
      { id: "assinatura-atual", fileName: "assinatura.png", mimeType: "image/png", mediaUrl: "/assinatura-atual" },
    ],
  });

  const placement = store.getState().activeFlow.documentSigningPlacement;
  assert.equal(placement.document.mediaUrl, undefined);
  assert.equal(placement.signature.mediaUrl, undefined);
});

test("não usa extensão para contornar MIME explícito incompatível no posicionamento", () => {
  const store = createConversationStore();
  store.ingestRemoteMessages([], {
    activeFlow: {
      id: "document_signing",
      title: "ASSINAR DOCUMENTOS",
      documentSigningPlacement: {
        stage: "document_signing_waiting_position",
        document: { fileName: "comprovante.pdf" },
        signature: { fileName: "assinatura.png" },
      },
    },
    attachments: [
      { id: "falso-pdf", fileName: "comprovante.pdf", mimeType: "image/png", mediaUrl: "/falso-pdf" },
      { id: "falsa-imagem", fileName: "assinatura.png", mimeType: "application/pdf", mediaUrl: "/falsa-imagem" },
    ],
  });

  const placement = store.getState().activeFlow.documentSigningPlacement;
  assert.equal(placement.document.mediaUrl, undefined);
  assert.equal(placement.signature.mediaUrl, undefined);
});

test("nova data substitui o relatório de LOG anterior em vez de manter a data antiga", () => {
  const store = createConversationStore({ historyMode: "current-step" });
  store.ingestRemoteMessages([{
    type: "poll",
    question: "LOG DE AÇÕES — 08/09/2026",
    options: [{ id: "audit_log_row:old", label: "1 • TAREFAS • CRIADO • 10:00" }],
  }]);
  store.setDraft("07/09/2026");
  const operation = store.beginText(undefined, { replaceAuditReport: true });
  store.confirmText(operation, {
    messages: [{
      type: "poll",
      question: "LOG DE AÇÕES — 07/09/2026",
      options: [{ id: "audit_log_row:new", label: "2 • TAREFAS • EDITADO • 11:00" }],
    }],
  });

  assert.equal(store.getState().messages.length, 1);
  assert.match(store.getState().messages[0].question, /07\/09\/2026/);
  assert.equal(store.getState().messages[0].options[0].id, "audit_log_row:new");
});

test("remove somente o anexo confirmado escolhido pelo usuário", () => {
  const store = createConversationStore();
  store.syncAttachments([
    { id: "a", fileName: "a.jpg", mediaUrl: "/api/portal-media/a" },
    { id: "b", fileName: "b.pdf", mediaUrl: "/api/portal-media/b" },
  ]);

  assert.equal(store.removeAttachment("a"), true);
  assert.deepEqual(store.getState().attachments.map(item => item.id), ["b"]);
  assert.equal(store.removeAttachment("a"), false);
});

test("respostas do fluxo sincronizam anexos sem duplicar o upload local", () => {
  const store = createConversationStore();
  const attachment = { id: "vm-1", fileName: "obra.jpg", mimeType: "image/jpeg", size: 4, mediaUrl: "/api/portal-media/a" };
  store.queueFiles([new File(["foto"], "obra.jpg")]);
  store.confirmFile(store.beginFile(store.getState().pendingFiles[0].id), { messages: [], attachments: [attachment] });
  assert.equal(store.getState().attachments?.length, 1);
  assert.equal(store.getState().attachments[0].id, "vm-1");
  store.confirmText(store.beginText("Confirmar"), { messages: [], attachments: [] });
  assert.equal(store.getState().attachments.length, 1);
  assert.equal(store.getState().attachments[0].id, "vm-1");
  store.ingestRemoteMessages([], { attachments: [attachment] });
  assert.equal(store.getState().attachments.length, 1);
});

test("sair limpa referências locais e invalida envio pendente sem apagar o arquivo original", () => {
  const store = createConversationStore();
  const file = new File(["foto"], "obra.jpg");
  store.queueFiles([file]);
  store.setDraft("Segredo");
  const operation = store.beginText();
  assert.equal(typeof store.clearSession, "function");
  store.clearSession();
  assert.deepEqual(store.getState().attachments, []);
  assert.deepEqual(store.getState().pendingFiles, []);
  assert.equal(store.getState().draft, "");
  assert.equal(store.confirmText(operation, { messages: [{ type: "text", text: "Resposta antiga" }] }), false);
  assert.equal(file.size, 4);
});

test("substitui a mensagem RHID navegada sem duplicar o relatório e preserva seu identificador", () => {
  const store = createConversationStore({ randomUUID: () => "novo-id" });
  store.ingestRemoteMessages([
    { id: "relatorio-rhid", type: "poll", question: "25/09/2026", options: [], detail_table: { reportDate: "2026-09-25" } },
    { type: "text", text: "Outra mensagem" },
  ]);

  assert.equal(store.replaceMessage("relatorio-rhid", {
    type: "poll", question: "24/09/2026", options: [], detail_table: { reportDate: "2026-09-24" },
  }), true);
  assert.equal(store.getState().messages.length, 2);
  assert.equal(store.getState().messages[0].id, "relatorio-rhid");
  assert.equal(store.getState().messages[0].detail_table.reportDate, "2026-09-24");
  assert.equal(store.replaceMessage("inexistente", { type: "text", text: "Ignorar" }), false);
});

for (const includeSnapshot of [true, false]) {
  test(`troca de fluxo com reset preserva novos e retira vinculados (snapshot=${includeSnapshot})`, () => {
    const store = createConversationStore();
    const fresh = { id: 'new', fileName: 'novo.pdf', mediaUrl: '/media/new' };
    store.syncAttachments([fresh, { id: 'old', mediaUrl: '/media/old', existing: true }]);
    store.ingestRemoteMessages([], { resetConversation: true,
      activeFlow: { id: 'launch', title: 'LANÇAMENTO' }, ...(includeSnapshot ? { attachments: [] } : {}) });
    assert.deepEqual(store.getState().attachments.map(item => item.id), ['new']);
    store.confirmText(store.beginText('Postar'), { resetConversation: true,
      results: [{ status: 'launch_completed' }], attachments: [fresh] });
    assert.deepEqual(store.getState().attachments, []);
  });
}
