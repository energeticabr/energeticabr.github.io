package br.com.energetica.energetico;

import java.util.ArrayList;
import java.util.List;

/** Holds access tokens for the active account, indexed by the permissions Microsoft granted. */
final class OAuthAccessTokenCache {
    private static final int MAX_TOKENS = 24;
    private final List<Token> tokens = new ArrayList<>();

    static final class Token {
        final String value;
        final String grantedScopes;
        final long expiresAt;

        Token(String value, String grantedScopes, long expiresAt) {
            this.value = value;
            this.grantedScopes = grantedScopes;
            this.expiresAt = expiresAt;
        }
    }

    void put(Token token) {
        if (token.value.isEmpty()) return;
        tokens.removeIf(previous -> previous.grantedScopes.equals(token.grantedScopes));
        tokens.add(0, token);
        if (tokens.size() > MAX_TOKENS) tokens.remove(tokens.size() - 1);
    }

    Token find(List<String> requestedScopes, long minimumExpiration) {
        tokens.removeIf(token -> token.expiresAt <= minimumExpiration);
        for (Token token : tokens) {
            if (OAuthScopeSupport.covers(token.grantedScopes, requestedScopes)) return token;
        }
        return null;
    }

    void clear() {
        tokens.clear();
    }
}
