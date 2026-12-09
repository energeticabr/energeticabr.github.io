package br.com.energetica.energetico;

import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyInfo;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import androidx.annotation.ChecksSdkIntAtLeast;
import androidx.annotation.RequiresApi;
import androidx.appcompat.app.AppCompatActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.concurrent.Executor;
import java.util.regex.Pattern;

@CapacitorPlugin(name = "DdaDeviceApproval")
public class DdaDeviceApprovalPlugin extends Plugin {
    private static final String ANDROID_KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS = "energetico.dda.device-approval.v1";
    private static final String UNSUPPORTED = "Este aparelho precisa de biometria forte e proteção de chaves por hardware para aprovar boletos.";
    private static final String CANCELLED = "A aprovação por biometria foi cancelada.";
    private static final Pattern ENROLLMENT = Pattern.compile("energetico-dda-enroll:v1:[a-f0-9]{64}");
    private static final Pattern SCHEDULE = Pattern.compile("energetico-dda-schedule:v1:[a-f0-9]{32}");

    // The prompt and all updates to its cancellation signal run on the UI thread.
    private CancellationSignal activePrompt;

    @PluginMethod
    public void publicKey(PluginCall call) {
        if (!requireSupported(call)) return;
        try {
            KeyStore.PrivateKeyEntry key = signingKey(Boolean.TRUE.equals(call.getBoolean("recoverInvalidated", false)));
            JSObject result = new JSObject();
            result.put("publicKey", Base64.encodeToString(key.getCertificate().getPublicKey().getEncoded(), Base64.NO_WRAP));
            call.resolve(result);
        } catch (GeneralSecurityException | IOException | RuntimeException error) {
            call.reject(UNSUPPORTED, "DDA_DEVICE_UNAVAILABLE");
        }
    }

    @PluginMethod
    public void sign(PluginCall call) {
        if (!requireSupported(call)) return;
        String message = call.getString("message", "");
        String reason = call.getString("reason", "");
        boolean enrollment = ENROLLMENT.matcher(message).matches();
        if ((!enrollment && !SCHEDULE.matcher(message).matches()) || reason.length() > 250) {
            call.reject("O pedido de aprovação do boleto é inválido.", "DDA_DEVICE_INVALID_REQUEST");
            return;
        }

        try {
            Signature signature = newSignature(signingKey(false));
            AppCompatActivity activity = getActivity();
            activity.runOnUiThread(() -> prompt(activity, call, signature, message, reason, enrollment));
        } catch (KeyPermanentlyInvalidatedException invalidated) {
            call.reject("A biometria deste aparelho mudou. É preciso vincular o aparelho novamente.", "DDA_DEVICE_KEY_CHANGED");
        } catch (GeneralSecurityException | IOException | RuntimeException error) {
            call.reject(UNSUPPORTED, "DDA_DEVICE_UNAVAILABLE");
        }
    }

    @ChecksSdkIntAtLeast(api = Build.VERSION_CODES.P)
    private static boolean requireSupported(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) return true;
        call.reject("A aprovação de boletos requer Android 9 ou posterior.", "DDA_DEVICE_UNAVAILABLE");
        return false;
    }

    @RequiresApi(Build.VERSION_CODES.P)
    private static synchronized KeyStore.PrivateKeyEntry signingKey(boolean recoverInvalidated) throws GeneralSecurityException, IOException {
        KeyStore keyStore = KeyStore.getInstance(ANDROID_KEYSTORE);
        keyStore.load(null);
        if (keyStore.containsAlias(KEY_ALIAS)) {
            KeyStore.PrivateKeyEntry existing = (KeyStore.PrivateKeyEntry) keyStore.getEntry(KEY_ALIAS, null);
            requireHardware(existing);
            if (!recoverInvalidated) return existing;
            try {
                // Initialize an operation to detect a key revoked after the device's biometrics changed.
                newSignature(existing);
                return existing;
            } catch (KeyPermanentlyInvalidatedException invalidated) {
                keyStore.deleteEntry(KEY_ALIAS);
            }
        }

        KeyGenParameterSpec.Builder parameters = new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            parameters.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
        } else {
            parameters.setUserAuthenticationValidityDurationSeconds(-1);
        }
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC", ANDROID_KEYSTORE);
        generator.initialize(parameters.build());
        generator.generateKeyPair();

        KeyStore.PrivateKeyEntry created = (KeyStore.PrivateKeyEntry) keyStore.getEntry(KEY_ALIAS, null);
        requireHardware(created);
        return created;
    }

    @SuppressWarnings("deprecation") // API 28–30 provide no getSecurityLevel().
    private static void requireHardware(KeyStore.PrivateKeyEntry key) throws GeneralSecurityException {
        KeyFactory factory = KeyFactory.getInstance(key.getPrivateKey().getAlgorithm(), ANDROID_KEYSTORE);
        KeyInfo info = factory.getKeySpec(key.getPrivateKey(), KeyInfo.class);
        if (!info.isInsideSecureHardware() || !info.isUserAuthenticationRequirementEnforcedBySecureHardware()) {
            throw new GeneralSecurityException("Hardware-backed biometric authorization unavailable");
        }
    }

    private static Signature newSignature(KeyStore.PrivateKeyEntry key) throws GeneralSecurityException {
        Signature signature = Signature.getInstance("SHA256withECDSA");
        signature.initSign(key.getPrivateKey());
        return signature;
    }

    @RequiresApi(Build.VERSION_CODES.P)
    private void prompt(AppCompatActivity activity, PluginCall call, Signature signature, String message, String reason,
                        boolean enrollment) {
        if (activity.isFinishing() || activity.isDestroyed()) {
            call.reject(CANCELLED, "DDA_DEVICE_CANCELLED");
            return;
        }
        if (activePrompt != null) {
            call.reject("Já existe uma aprovação por biometria em andamento.", "DDA_DEVICE_BUSY");
            return;
        }

        CancellationSignal cancellation = new CancellationSignal();
        activePrompt = cancellation;
        Executor main = activity::runOnUiThread;
        try {
            BiometricPrompt.Builder builder = new BiometricPrompt.Builder(activity)
                .setTitle(enrollment ? "Vincular este aparelho" : "Aprovar agendamento de boleto")
                .setNegativeButton("Voltar", main, (dialog, which) -> {
                    if (completePrompt(cancellation)) call.reject(CANCELLED, "DDA_DEVICE_CANCELLED");
                });
            if (!reason.trim().isEmpty()) builder.setDescription(reason);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) builder.setConfirmationRequired(true);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                builder.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG);
            }

            BiometricPrompt biometricPrompt = builder.build();
            biometricPrompt.authenticate(new BiometricPrompt.CryptoObject(signature), cancellation, main,
                new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                        if (!completePrompt(cancellation)) return;
                        BiometricPrompt.CryptoObject crypto = result.getCryptoObject();
                        if (crypto == null || crypto.getSignature() == null) {
                            call.reject(UNSUPPORTED, "DDA_DEVICE_UNAVAILABLE");
                            return;
                        }
                        try {
                            crypto.getSignature().update(message.getBytes(StandardCharsets.UTF_8));
                            JSObject proof = new JSObject();
                            proof.put("signature", Base64.encodeToString(crypto.getSignature().sign(), Base64.NO_WRAP));
                            call.resolve(proof);
                        } catch (GeneralSecurityException | RuntimeException error) {
                            call.reject("Não foi possível assinar a aprovação do boleto.", "DDA_DEVICE_SIGNATURE_FAILED");
                        }
                    }

                    @Override
                    public void onAuthenticationError(int code, CharSequence feedback) {
                        if (!completePrompt(cancellation)) return;
                        if (code == BiometricPrompt.BIOMETRIC_ERROR_CANCELED
                            || code == BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED) {
                            call.reject(CANCELLED, "DDA_DEVICE_CANCELLED");
                        } else {
                            call.reject(feedback == null ? UNSUPPORTED : feedback.toString(), "DDA_DEVICE_BIOMETRIC_ERROR");
                        }
                    }
                });
        } catch (RuntimeException error) {
            if (completePrompt(cancellation)) call.reject(UNSUPPORTED, "DDA_DEVICE_UNAVAILABLE");
        }
    }

    private boolean completePrompt(CancellationSignal cancellation) {
        if (activePrompt != cancellation) return false;
        activePrompt = null;
        return true;
    }

    @Override
    protected void handleOnDestroy() {
        getActivity().runOnUiThread(() -> {
            CancellationSignal cancellation = activePrompt;
            if (cancellation != null) cancellation.cancel();
        });
    }
}
