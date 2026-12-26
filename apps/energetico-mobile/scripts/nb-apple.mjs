import { appendFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createAppleClient } from "./app-store-submission.mjs";
import { attachLatestTestFlightBuild } from "./attach-testflight-build.mjs";
import {
  createTesterPayload, findExistingTester, findAppStoreUser, findPendingInvitation,
  loadGroupTesters, parseAllowedEmails, planTesterChanges,
} from "./manage-testflight-testers.mjs";
import { PRACTICE_ONLY, NB_APP_NAME, NB_BUNDLE_ID } from "../src/nb-participacoes.js";

const client = createAppleClient();
const groupName = "NB Validação";
const signingProfiles = [
  { bundle: NB_BUNDLE_ID, name: PRACTICE_ONLY ? "NB AppStore" : "NBPAR AppStore", file: "nb-app.mobileprovision" },
  { bundle: `${NB_BUNDLE_ID}.share`, name: PRACTICE_ONLY ? "NB Share AppStore" : "NBPAR Share AppStore", file: "nb-share.mobileprovision" },
];
const app = async () => {
  const { data } = await client.request("GET", `/v1/apps?filter[bundleId]=${NB_BUNDLE_ID}`);
  return data?.find(item => item.attributes?.bundleId === NB_BUNDLE_ID);
};

function allowedTesters() {
  const primary = parseAllowedEmails(process.env.NBPAR_TESTER_EMAIL ?? "");
  const secondary = parseAllowedEmails(process.env.NBPAR_SECOND_TESTER_EMAIL ?? "");
  if (primary.length !== 1 || secondary.length !== 1) throw new Error("Configure um e-mail por testador.");
  return parseAllowedEmails([...primary, ...secondary]);
}

async function confirmTesters(groupId, emails) {
  const testers = await loadGroupTesters(client, groupId);
  const { missing, remove } = planTesterChanges(testers, emails);
  if (remove.length || missing.includes(emails[0])) {
    throw new Error("Confira os membros do grupo NB Validação.");
  }
  return missing[0];
}

async function prepareTesterAccess(appId, groupId, sendInvitation = false) {
  const emails = allowedTesters();
  const email = await confirmTesters(groupId, emails);
  if (!email) return "TESTER_CONFIRMED";
  const user = await findAppStoreUser(client, email);
  if (user) {
    const existing = await findExistingTester(client, email);
    if (await confirmTesters(groupId, emails)) {
      if (existing) {
        await client.request("POST", `/v1/betaGroups/${groupId}/relationships/betaTesters`, {
          data: [{ type: "betaTesters", id: existing.id }],
        });
      } else {
        await client.request("POST", "/v1/betaTesters", createTesterPayload(email, groupId));
      }
    }
    if (await confirmTesters(groupId, emails)) throw new Error("Inclusão pendente na Apple.");
    return "BOTH_TESTERS_CONFIRMED";
  }
  if (!sendInvitation) return "AWAITING_ACCEPTANCE";
  let pending = await findPendingInvitation(client, email);
  if (!pending) {
    await client.request("POST", "/v1/userInvitations", {
      data: {
        type: "userInvitations",
        attributes: {
          email, firstName: "Amael", lastName: "Notini", roles: ["MARKETING"],
          allAppsVisible: false, provisioningAllowed: false,
        },
        relationships: { visibleApps: { data: [{ type: "apps", id: appId }] } },
      },
    });
    pending = await findPendingInvitation(client, email);
    if (!pending) throw new Error("Convite ainda não confirmado na Apple.");
  }
  const { data: apps } = await client.request("GET", `/v1/userInvitations/${pending.id}/visibleApps?limit=200`);
  if (pending.attributes?.allAppsVisible !== false || apps?.length !== 1 || apps[0].id !== appId) {
    throw new Error("O convite existente não está limitado ao NBPAR.");
  }
  return "INVITATION_PENDING";
}

async function registerBundle(identifier, name) {
  const find = async () => {
    const { data } = await client.request("GET", `/v1/bundleIds?filter[identifier]=${identifier}`);
    return data?.find(item => item.attributes?.identifier === identifier);
  };
  if (!await find()) {
    try {
      await client.request("POST", "/v1/bundleIds", {
        data: { type: "bundleIds", attributes: { identifier, name, platform: "IOS" } },
      });
    } catch (error) {
      if (!/HTTP 409|timed out|timeout/i.test(error.message) || !await find()) throw error;
    }
  }
  if (!await find()) throw new Error(`Identificador não confirmado: ${identifier}`);
  console.log(`Identificador confirmado: ${identifier}`);
}

async function ensureGroup(appId) {
  const find = async () => {
    const { data } = await client.request("GET", `/v1/apps/${appId}/betaGroups?limit=200`);
    return data?.find(item => item.attributes?.name === groupName && item.attributes?.isInternalGroup === true);
  };
  if (!await find()) {
    try {
      await client.request("POST", "/v1/betaGroups", {
        data: {
          type: "betaGroups",
          attributes: { name: groupName, isInternalGroup: true, hasAccessToAllBuilds: false },
          relationships: { app: { data: { type: "apps", id: appId } } },
        },
      });
    } catch (error) {
      if (!/HTTP 409|timed out|timeout/i.test(error.message) || !await find()) throw error;
    }
  }
  const group = await find();
  if (!group) throw new Error("Grupo interno NB não confirmado na Apple.");
  console.log(`Grupo interno confirmado: ${groupName}`);
  return group.id;
}

async function loadProfile({ bundle, name }) {
  const { data: bundles } = await client.request("GET", `/v1/bundleIds?filter[identifier]=${bundle}`);
  const bundleId = bundles?.find(item => item.attributes?.identifier === bundle)?.id;
  if (!bundleId) throw new Error(`Bundle não localizado: ${bundle}`);
  const { data: profiles } = await client.request("GET", `/v1/bundleIds/${bundleId}/profiles?limit=200`);
  const profile = profiles?.find(item => item.attributes?.name === name
    && item.attributes?.profileType === "IOS_APP_STORE"
    && item.attributes?.profileState === "ACTIVE"
    && Date.parse(item.attributes.expirationDate) > Date.now());
  return { bundleId, profile };
}

async function prepareSigning({ allowCreate }) {
  const [main, extension] = await Promise.all(signingProfiles.map(loadProfile));
  if (!main.profile) throw new Error("Perfil principal NB AppStore não encontrado.");
  if (!extension.profile && allowCreate) {
    const { data: certificates } = await client.request("GET", `/v1/profiles/${main.profile.id}/relationships/certificates`);
    if (certificates?.length !== 1 || certificates[0].type !== "certificates") {
      throw new Error("O perfil principal não confirmou um único certificado de distribuição.");
    }
    try {
      await client.request("POST", "/v1/profiles", {
        data: {
          type: "profiles",
          attributes: { name: signingProfiles[1].name, profileType: "IOS_APP_STORE" },
          relationships: {
            bundleId: { data: { type: "bundleIds", id: extension.bundleId } },
            certificates: { data: certificates },
          },
        },
      });
    } catch (error) {
      if (!/HTTP 409|timed out|timeout/i.test(error.message) || !(await loadProfile(signingProfiles[1])).profile) throw error;
    }
    extension.profile = (await loadProfile(signingProfiles[1])).profile;
  }
  if (!extension.profile) throw new Error("Perfil NB Share AppStore não encontrado.");
  for (const [index, { profile }] of [main, extension].entries()) {
    const base64 = profile.attributes.profileContent;
    if (typeof base64 !== "string" || !/^[A-Za-z0-9+/=]+$/.test(base64)) throw new Error("Conteúdo de perfil inválido.");
    await writeFile(join(process.env.RUNNER_TEMP, signingProfiles[index].file), Buffer.from(base64, "base64"), { mode: 0o600 });
    console.log(`Perfil localizado: ${signingProfiles[index].name}`);
  }
}

async function waitForSigningProfiles() {
  for (let attempt = 1; attempt <= 40; attempt++) {
    try {
      await prepareSigning({ allowCreate: false });
      return;
    } catch (error) {
      if (error.message !== "Perfil NB Share AppStore não encontrado." || attempt === 40) throw error;
      if (attempt === 1 || attempt % 5 === 0) console.log("Aguardando o perfil NB Share AppStore.");
      await new Promise(resolve => setTimeout(resolve, 30_000));
    }
  }
}

const mode = process.argv[2];
if (mode === "register") {
  await registerBundle(NB_BUNDLE_ID, NB_APP_NAME);
  await registerBundle(`${NB_BUNDLE_ID}.share`, `${NB_APP_NAME} Share`);
}
const record = await app();
if (!record) {
  console.log(`Cadastro do app pendente no App Store Connect para ${NB_BUNDLE_ID}.`);
  if (mode !== "register") process.exitCode = 1;
} else {
  console.log(`Cadastro do app confirmado para ${NB_BUNDLE_ID}.`);
  if (mode === "tester-check") {
    console.log(await prepareTesterAccess(record.id, await ensureGroup(record.id)));
  }
  if (mode === "tester-access") {
    const groupId = await ensureGroup(record.id);
    console.log(await prepareTesterAccess(record.id, groupId, true));
  }
  if (mode === "group") await ensureGroup(record.id);
  if (mode === "profiles" || mode === "setup-signing") await prepareSigning({ allowCreate: mode === "setup-signing" });
  if (mode === "wait-profiles") await waitForSigningProfiles();
  if (mode === "attach") {
    const groupId = await ensureGroup(record.id);
    const emails = allowedTesters();
    await confirmTesters(groupId, emails);
    console.log(JSON.stringify(await attachLatestTestFlightBuild(client, {
      appId: record.id, groupName, requireInternal: true,
    })));
    await confirmTesters(groupId, emails);
    console.log("Grupo do NBPAR validado no App Store Connect.");
  }
}
if (process.env.GITHUB_STEP_SUMMARY && mode !== "attach") {
  await appendFile(process.env.GITHUB_STEP_SUMMARY, `- App Store Connect: ${record ? "cadastro localizado" : "cadastro pendente"}\n`);
}
