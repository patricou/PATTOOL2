package com.pat.service;

/**
 * Échec d'un appel à l'archive ESA Gaia, ramené à un code stable pour le front.
 * {@code bad_request}, {@code rejected}, {@code query}, {@code too_large}, {@code overloaded},
 * {@code timeout}, {@code not_found}, {@code unexpected} ou {@code unavailable}.
 */
public class GaiaProxyException extends RuntimeException {

    private final String code;
    private final String detail;

    public GaiaProxyException(String code, String detail) {
        super(detail == null || detail.isBlank() ? code : detail);
        this.code = code;
        this.detail = detail == null || detail.isBlank() ? null : detail;
    }

    public String code() {
        return code;
    }

    public String detail() {
        return detail;
    }
}
