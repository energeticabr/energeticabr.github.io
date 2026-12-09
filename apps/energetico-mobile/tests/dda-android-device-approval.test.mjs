import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const android = new URL("../android/app/src/main/", import.meta.url);
const java = new URL("java/br/com/energetica/energetico/", android);

test("Android requires hardware and a fresh strong biometric for DDA signatures", async () => {
  const [activity, manifest, plugin] = await Promise.all([
    readFile(new URL("MainActivity.java", java), "utf8"),
    readFile(new URL("AndroidManifest.xml", android), "utf8"),
    readFile(new URL("DdaDeviceApprovalPlugin.java", java), "utf8"),
  ]);

  assert.match(activity, /registerPlugin\(DdaDeviceApprovalPlugin\.class\)/);
  assert.match(manifest, /android\.permission\.USE_BIOMETRIC/);
  assert.match(plugin, /@CapacitorPlugin\(name = "DdaDeviceApproval"\)/);
  assert.match(plugin, /KeyPairGenerator\.getInstance\("EC", ANDROID_KEYSTORE\)/);
  assert.match(plugin, /new ECGenParameterSpec\("secp256r1"\)/);
  assert.match(plugin, /isUserAuthenticationRequirementEnforcedBySecureHardware\(\)/);
  assert.match(plugin, /setUserAuthenticationParameters\(0, KeyProperties\.AUTH_BIOMETRIC_STRONG\)/);
  assert.match(plugin, /setUserAuthenticationValidityDurationSeconds\(-1\)/);
  assert.match(plugin, /setInvalidatedByBiometricEnrollment\(true\)/);
  assert.match(plugin, /setAllowedAuthenticators\(BiometricManager\.Authenticators\.BIOMETRIC_STRONG\)/);
  assert.match(plugin, /biometricPrompt\.authenticate\(new BiometricPrompt\.CryptoObject\(signature\)/);
  assert.match(plugin, /onAuthenticationSucceeded[\s\S]*?crypto\.getSignature\(\)\.sign\(\)/);
  assert.doesNotMatch(plugin, /AUTH_DEVICE_CREDENTIAL|DEVICE_CREDENTIAL\)/);
});
