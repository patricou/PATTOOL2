package com.pat.service;

import com.pat.controller.dto.SunDayObserverRequest;
import com.pat.controller.dto.SunDayPointDto;
import com.pat.controller.dto.SunDaySeriesDto;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.time.DateTimeException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;

/**
 * Sunrise / sunset series for one observer, from one year back to one year ahead.
 * Values are computed on demand and are not stored.
 */
@Service
public class SunDayService {

    private static final DateTimeFormatter CLOCK = DateTimeFormatter.ofPattern("HH:mm:ss");

    /** Today's sunrise and sunset, computed with the same NOAA method as the chart. */
    public SunDayPointDto today(SunDayObserverRequest request) {
        Observer observer = parseObserver(request);
        LocalDate today = LocalDate.now(observer.zone());
        return pointFor(today, observer, today);
    }

    public SunDaySeriesDto series(SunDayObserverRequest request) {
        Observer observer = parseObserver(request);
        ZoneId zone = observer.zone();
        LocalDate today = LocalDate.now(zone);
        LocalDate from = today.minusYears(1);
        LocalDate to = today.plusYears(1);
        List<SunDayPointDto> points = new ArrayList<>();
        for (LocalDate date = from; !date.isAfter(to); date = date.plusDays(1)) {
            points.add(pointFor(date, observer, today));
        }
        return new SunDaySeriesDto(
                observer.latitude,
                observer.longitude,
                observer.altitudeM,
                observer.timeZone,
                today.toString(),
                points
        );
    }

    private SunDayPointDto pointFor(LocalDate date, Observer observer, LocalDate today) {
        ZoneId zone = observer.zone();
        SolarTimesCalculator.SunDayTimes day = SolarTimesCalculator.forDate(
                date, observer.latitude, observer.longitude, observer.altitudeM, zone);
        SolarTimesCalculator.SunDayTimes previous = SolarTimesCalculator.forDate(
                date.minusDays(1), observer.latitude, observer.longitude, observer.altitudeM, zone);
        Integer dayLen = day.dayLengthSec();
        Integer prevLen = previous.dayLengthSec();
        Double riseMin = minuteOfDay(day.sunrise(), zone);
        Double setMin = minuteOfDay(day.sunset(), zone);
        Double prevRiseMin = minuteOfDay(previous.sunrise(), zone);
        Double prevSetMin = minuteOfDay(previous.sunset(), zone);
        return new SunDayPointDto(
                date.toString(),
                clock(day.sunrise(), zone),
                clock(day.sunset(), zone),
                riseMin,
                setMin,
                clockDeltaSec(riseMin, prevRiseMin),
                clockDeltaSec(setMin, prevSetMin),
                dayLen,
                dayLen != null && prevLen != null ? dayLen - prevLen : null,
                date.isAfter(today)
        );
    }

    private Observer parseObserver(SunDayObserverRequest request) {
        if (request == null || request.latitude() == null || request.longitude() == null) {
            throw new IllegalArgumentException("coordinates");
        }
        double lat = request.latitude();
        double lon = request.longitude();
        if (!Double.isFinite(lat) || !Double.isFinite(lon) || lat < -90d || lat > 90d || lon < -180d || lon > 180d) {
            throw new IllegalArgumentException("coordinates");
        }
        double alt = request.altitudeM() != null && Double.isFinite(request.altitudeM()) ? request.altitudeM() : 0d;
        String zone = StringUtils.hasText(request.timeZone()) ? request.timeZone().trim() : "Europe/Paris";
        try {
            ZoneId.of(zone);
        } catch (DateTimeException ex) {
            throw new IllegalArgumentException("timeZone");
        }
        return new Observer(lat, lon, alt, zone);
    }

    private static String clock(Instant instant, ZoneId zone) {
        if (instant == null) {
            return null;
        }
        return CLOCK.format(instant.atZone(zone));
    }

    private static Double minuteOfDay(Instant instant, ZoneId zone) {
        if (instant == null) {
            return null;
        }
        ZonedDateTime local = instant.atZone(zone);
        return local.getHour() * 60d + local.getMinute() + local.getSecond() / 60d;
    }

    /** Clock-time shift versus the previous civil day, in seconds. Positive means later. */
    private static Integer clockDeltaSec(Double todayMinute, Double previousMinute) {
        if (todayMinute == null || previousMinute == null) {
            return null;
        }
        return (int) Math.round((todayMinute - previousMinute) * 60d);
    }

    private record Observer(double latitude, double longitude, double altitudeM, String timeZone) {
        ZoneId zone() {
            return ZoneId.of(timeZone);
        }
    }
}
