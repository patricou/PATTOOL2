package com.pat.repo.domain;

import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.index.CompoundIndex;
import org.springframework.data.mongodb.core.mapping.Document;

import java.time.Instant;

/**
 * One sunrise / sunset snapshot per position and civil day.
 * Shared across users: the key is the observer place, not the account.
 */
@Document(collection = "sun_day_records")
@CompoundIndex(name = "position_date", def = "{'positionKey': 1, 'localDate': 1}", unique = true)
public class SunDayRecord {

    @Id
    private String id;

    /** Rounded observer place: latitude, longitude, altitude. */
    private String positionKey;

    /** Civil date at the observer, {@code yyyy-MM-dd}. One row per position and day. */
    private String localDate;

    private Instant sunriseAt;
    private Instant sunsetAt;

    /** Local clock {@code HH:mm:ss} at the observer. */
    private String sunriseLocal;
    private String sunsetLocal;

    /** Minutes after local midnight, for the chart. */
    private Double sunriseMinute;
    private Double sunsetMinute;

    private Integer dayLengthSec;

    /** Seconds longer (+) or shorter (−) than the previous day. */
    private Integer dayLengthDeltaSec;

    private Double latitude;
    private Double longitude;
    private Double altitudeM;
    private String timeZone;

    private Instant recordedAt;

    public String getId() {
        return id;
    }

    public void setId(String id) {
        this.id = id;
    }

    public String getPositionKey() {
        return positionKey;
    }

    public void setPositionKey(String positionKey) {
        this.positionKey = positionKey;
    }

    public String getLocalDate() {
        return localDate;
    }

    public void setLocalDate(String localDate) {
        this.localDate = localDate;
    }

    public Instant getSunriseAt() {
        return sunriseAt;
    }

    public void setSunriseAt(Instant sunriseAt) {
        this.sunriseAt = sunriseAt;
    }

    public Instant getSunsetAt() {
        return sunsetAt;
    }

    public void setSunsetAt(Instant sunsetAt) {
        this.sunsetAt = sunsetAt;
    }

    public String getSunriseLocal() {
        return sunriseLocal;
    }

    public void setSunriseLocal(String sunriseLocal) {
        this.sunriseLocal = sunriseLocal;
    }

    public String getSunsetLocal() {
        return sunsetLocal;
    }

    public void setSunsetLocal(String sunsetLocal) {
        this.sunsetLocal = sunsetLocal;
    }

    public Double getSunriseMinute() {
        return sunriseMinute;
    }

    public void setSunriseMinute(Double sunriseMinute) {
        this.sunriseMinute = sunriseMinute;
    }

    public Double getSunsetMinute() {
        return sunsetMinute;
    }

    public void setSunsetMinute(Double sunsetMinute) {
        this.sunsetMinute = sunsetMinute;
    }

    public Integer getDayLengthSec() {
        return dayLengthSec;
    }

    public void setDayLengthSec(Integer dayLengthSec) {
        this.dayLengthSec = dayLengthSec;
    }

    public Integer getDayLengthDeltaSec() {
        return dayLengthDeltaSec;
    }

    public void setDayLengthDeltaSec(Integer dayLengthDeltaSec) {
        this.dayLengthDeltaSec = dayLengthDeltaSec;
    }

    public Double getLatitude() {
        return latitude;
    }

    public void setLatitude(Double latitude) {
        this.latitude = latitude;
    }

    public Double getLongitude() {
        return longitude;
    }

    public void setLongitude(Double longitude) {
        this.longitude = longitude;
    }

    public Double getAltitudeM() {
        return altitudeM;
    }

    public void setAltitudeM(Double altitudeM) {
        this.altitudeM = altitudeM;
    }

    public String getTimeZone() {
        return timeZone;
    }

    public void setTimeZone(String timeZone) {
        this.timeZone = timeZone;
    }

    public Instant getRecordedAt() {
        return recordedAt;
    }

    public void setRecordedAt(Instant recordedAt) {
        this.recordedAt = recordedAt;
    }
}
