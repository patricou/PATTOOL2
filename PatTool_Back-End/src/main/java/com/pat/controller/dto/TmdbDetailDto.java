package com.pat.controller.dto;

import java.util.List;

/** TMDB movie or TV detail, including a short cast, an optional YouTube trailer key, and watch offers. */
public record TmdbDetailDto(
        boolean configured,
        String error,
        Long id,
        String mediaType,
        String title,
        String originalTitle,
        String tagline,
        String overview,
        String posterUrl,
        String backdropUrl,
        String date,
        Double voteAverage,
        Integer voteCount,
        Integer runtime,
        List<String> genres,
        String status,
        Integer seasons,
        Integer episodes,
        String trailerKey,
        List<TmdbVideoDto> videos,
        String tmdbUrl,
        List<TmdbCreditDto> cast,
        String watchCountry,
        String watchLink,
        List<TmdbWatchProviderDto> watchFlatrate,
        List<TmdbWatchProviderDto> watchRent,
        List<TmdbWatchProviderDto> watchBuy,
        List<TmdbWatchProviderDto> watchFree
) {
    public static TmdbDetailDto missingKey() {
        return empty(false, "missing_api_key");
    }

    public static TmdbDetailDto failure(String error) {
        return empty(true, error);
    }

    private static TmdbDetailDto empty(boolean configured, String error) {
        return new TmdbDetailDto(
                configured, error, null, null, null, null, null, null,
                null, null, null, null, null, null, List.of(), null, null, null, null, List.of(), null, List.of(),
                null, null, List.of(), List.of(), List.of(), List.of());
    }
}
