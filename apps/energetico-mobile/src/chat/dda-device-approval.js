const quotePattern = /^[a-f0-9]{32}$/;
const codePattern = /^[a-f0-9]{64}$/;

function deviceError(message) {
  return Object.assign(new Error(message), { status: 422 });
}

export function createDdaDeviceScheduler({ request, approval, assertSession }) {
  const assertActive = options => {
    options?.signal?.throwIfAborted();
    assertSession();
  };

  async function sign(message, reason, options) {
    let result;
    try {
      result = await approval.sign({ message, reason });
    } catch (error) {
      if (['DDA_DEVICE_KEY_INVALIDATED', 'DDA_DEVICE_KEY_CHANGED'].includes(error?.code)) {
        throw deviceError('A biometria deste celular mudou. Cadastre o aparelho novamente.');
      }
      throw deviceError('A biometria do celular não confirmou a operação.');
    }
    assertActive(options);
    if (!result?.signature) throw deviceError('O celular não emitiu a assinatura da operação.');
    return result.signature;
  }

  return async (operation, payload = {}, options) => {
    assertActive(options);
    if (operation === 'device_status' && approval) {
      let key;
      try {
        key = await approval.publicKey();
      } catch {
        // The owner can still see the enrollment option and recover a key
        // explicitly after the server issues a replacement enrollment code.
      }
      payload = key?.publicKey ? { publicKey: key.publicKey } : {};
    }
    if (operation === 'device_enroll') {
      if (!approval || !codePattern.test(payload.code || '')) throw deviceError('Informe o código de cadastro no celular.');
      let key;
      try {
        key = await approval.publicKey({ recoverInvalidated: true });
      } catch {
        throw deviceError('O celular não conseguiu criar a chave biométrica. Confira se a biometria está ativa no aparelho.');
      }
      assertActive(options);
      if (!key?.publicKey) throw deviceError('O celular não apresentou uma chave de cadastro.');
      const signature = await sign('energetico-dda-enroll:v1:' + payload.code, 'Cadastrar este celular no DDA.', options);
      payload = { code: payload.code, publicKey: key.publicKey, signature };
    }
    if (operation === 'confirm') {
      if (!approval || !quotePattern.test(payload.quoteId || '')) {
        throw deviceError('Confirme o agendamento no celular autorizado.');
      }
      const signature = await sign('energetico-dda-schedule:v1:' + payload.quoteId, payload.reason, options);
      payload = { quoteId: payload.quoteId, signature };
    }
    assertActive(options);
    const result = await request(operation, payload, options);
    assertActive(options);
    return result;
  };
}
