package com.pat.controller.dto;

import java.util.List;

/**
 * Create or rename a user playlist. {@code track} and {@code tracks} are optional and only used on create.
 */
public class DeezerPlaylistWriteRequest {

    private String name;
    private DeezerTrackDto track;
    private List<DeezerTrackDto> tracks;

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }

    public DeezerTrackDto getTrack() {
        return track;
    }

    public void setTrack(DeezerTrackDto track) {
        this.track = track;
    }

    public List<DeezerTrackDto> getTracks() {
        return tracks;
    }

    public void setTracks(List<DeezerTrackDto> tracks) {
        this.tracks = tracks;
    }
}
