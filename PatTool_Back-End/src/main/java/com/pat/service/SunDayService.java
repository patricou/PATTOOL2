package com.pat.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.pat.controller.dto.SunDayObserverRequest;
import com.pat.controller.dto.SunDayPointDto;
import com.pat.controller.dto.SunDaySeriesDto;
import com.pat.repo.SunDayRecordRepository;
import com.pat.repo.domain.SunDayRecord;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.Sort;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.index.Index;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import jakarta.annotation.PostConstruct;

import java.time.DateTimeException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * Daily sunrise / sunset archive and ±1 year series.
 * Persistence is per position and civil day, not per user.
 */
@Service
public class SunDayService {

    private static final Logger log = LoggerFactory.getLogger(SunDayService.class);
    static final String OBSERVERS_KEY = "sun.observers";
    private static final DateTimeFormatter CLOCK = DateTimeFormatter.ofPattern("HH:mm:ss");
    private static final TypeReference<List<Observer>> OBSERVER_LIST = new TypeReference<>() {
    };

    private final SunDayRecordRepository repository;
    private final AppParameterService appParameterService;
    private final ObjectMapper objectMapper;
    private final MongoTemplate mongoTemplate;

    public SunDayService(
            SunDayRecordRepository repository,
            AppParameterService appParameterService,
            ObjectMapper objectMapper,
            MongoTemplate mongoTemplate) {
        this.repository = repository;
        this.appParameterService = appParameterService;
        this.objectMapper = objectMapper;
        this.mongoTemplate = mongoTemplate;
    }

    @PostConstruct
    public void ensureIndexes() {
        try {
            mongoTemplate.indexOps(SunDayRecord.class).ensureIndex(
                    new Index()
                            .on("positionKey", Sort.Direction.ASC)
                            .on("localDate", Sort.Direction.ASC)
                            .unique()
                            .named("position_date")
            );
        } catch (Exception ex) {
            log.warn("Could not ensure sun_day_records index: {}", ex.getMessage());
        }
    }

    public static class Observer {
        public double latitude;
        public double longitude;
        public double altitudeM;
        public String timeZone;

        public Observer() {
        }

        public Observer(double latitude, double longitude, double altitudeM, String timeZone) {
            this.latitude = latitude;
            this.longitude = longitude;
            this.altitudeM = altitudeM;
            this.timeZone = timeZone;
        }

        ZoneId zone() {
            return ZoneId.of(timeZone);
        }

        String positionKey() {
            return SunDayService.positionKey(latitude, longitude, altitudeM);
        }
    }

    public SunDayRecord rememberObserverAndRecordToday(SunDayObserverRequest request) {
        Observer observer = parseObserver(request);
        rememberObserver(observer);
        return recordToday(observer);
    }

    public void recordTodayForKnownPositions() {
        for (Observer observer : loadObservers()) {
            try {
                recordToday(observer);
            } catch (Exception ex) {
                log.warn("Sun day record failed for {}: {}", observer.positionKey(), ex.getMessage());
            }
        }
    }

    public List<SunDayRecord> history(SunDayObserverRequest request) {
        Observer observer = parseObserver(request);
        return repository.findByPositionKeyOrderByLocalDateAsc(observer.positionKey());
    }

    public SunDaySeriesDto series(SunDayObserverRequest request) {
        Observer observer = parseObserver(request);
        ZoneId zone = observer.zone();
        LocalDate today = LocalDate.now(zone);
        LocalDate from = today.minusYears(1);
        LocalDate to = today.plusYears(1);
        Set<String> persistedDates = new HashSet<>();
        for (SunDayRecord record : repository.findByPositionKeyOrderByLocalDateAsc(observer.positionKey())) {
            if (record.getLocalDate() != null) {
                persistedDates.add(record.getLocalDate());
            }
        }
        List<SunDayPointDto> points = new ArrayList<>();
        for (LocalDate date = from; !date.isAfter(to); date = date.plusDays(1)) {
            points.add(pointFor(date, observer, today, persistedDates.contains(date.toString())));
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

    static String positionKey(double latitude, double longitude, double altitudeM) {
        return String.format(Locale.US, "%.4f|%.4f|%d", latitude, longitude, Math.round(altitudeM));
    }

    private SunDayRecord recordToday(Observer observer) {
        ZoneId zone = observer.zone();
        LocalDate today = LocalDate.now(zone);
        String key = observer.positionKey();
        Optional<SunDayRecord> existing = repository.findByPositionKeyAndLocalDate(key, today.toString());
        if (existing.isPresent()) {
            return existing.get();
        }
        SunDayRecord record = new SunDayRecord();
        fill(record, today, observer);
        SunDayRecord saved = repository.save(record);
        log.info("Sun day {} @ {} saved: rise={} set={} delta={}s",
                saved.getLocalDate(), saved.getPositionKey(),
                saved.getSunriseLocal(), saved.getSunsetLocal(), saved.getDayLengthDeltaSec());
        return saved;
    }

    private void fill(SunDayRecord record, LocalDate date, Observer observer) {
        ZoneId zone = observer.zone();
        SolarTimesCalculator.SunDayTimes today = SolarTimesCalculator.forDate(
                date, observer.latitude, observer.longitude, observer.altitudeM, zone);
        SolarTimesCalculator.SunDayTimes yesterday = SolarTimesCalculator.forDate(
                date.minusDays(1), observer.latitude, observer.longitude, observer.altitudeM, zone);
        record.setPositionKey(observer.positionKey());
        record.setLocalDate(date.toString());
        record.setSunriseAt(today.sunrise());
        record.setSunsetAt(today.sunset());
        record.setSunriseLocal(clock(today.sunrise(), zone));
        record.setSunsetLocal(clock(today.sunset(), zone));
        record.setSunriseMinute(minuteOfDay(today.sunrise(), zone));
        record.setSunsetMinute(minuteOfDay(today.sunset(), zone));
        record.setDayLengthSec(today.dayLengthSec());
        Integer todayLen = today.dayLengthSec();
        Integer yesterdayLen = yesterday.dayLengthSec();
        record.setDayLengthDeltaSec(todayLen != null && yesterdayLen != null ? todayLen - yesterdayLen : null);
        record.setLatitude(observer.latitude);
        record.setLongitude(observer.longitude);
        record.setAltitudeM(observer.altitudeM);
        record.setTimeZone(observer.timeZone);
        record.setRecordedAt(Instant.now());
    }

    private SunDayPointDto pointFor(LocalDate date, Observer observer, LocalDate today, boolean persisted) {
        ZoneId zone = observer.zone();
        SolarTimesCalculator.SunDayTimes day = SolarTimesCalculator.forDate(
                date, observer.latitude, observer.longitude, observer.altitudeM, zone);
        SolarTimesCalculator.SunDayTimes previous = SolarTimesCalculator.forDate(
                date.minusDays(1), observer.latitude, observer.longitude, observer.altitudeM, zone);
        Integer dayLen = day.dayLengthSec();
        Integer prevLen = previous.dayLengthSec();
        return new SunDayPointDto(
                date.toString(),
                clock(day.sunrise(), zone),
                clock(day.sunset(), zone),
                minuteOfDay(day.sunrise(), zone),
                minuteOfDay(day.sunset(), zone),
                dayLen,
                dayLen != null && prevLen != null ? dayLen - prevLen : null,
                persisted,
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

    private void rememberObserver(Observer observer) {
        try {
            Map<String, Observer> byKey = new LinkedHashMap<>();
            for (Observer known : loadObservers()) {
                byKey.put(known.positionKey(), known);
            }
            byKey.put(observer.positionKey(), observer);
            String json = objectMapper.writeValueAsString(new ArrayList<>(byKey.values()));
            appParameterService.setJson(OBSERVERS_KEY, json, "Known sun observers, one entry per position.");
        } catch (Exception ex) {
            log.warn("Could not store sun observer: {}", ex.getMessage());
        }
    }

    private List<Observer> loadObservers() {
        String json = appParameterService.getString(OBSERVERS_KEY, null);
        if (!StringUtils.hasText(json)) {
            return List.of();
        }
        try {
            List<Observer> observers = objectMapper.readValue(json, OBSERVER_LIST);
            if (observers == null) {
                return List.of();
            }
            List<Observer> valid = new ArrayList<>();
            for (Observer observer : observers) {
                if (observer != null && StringUtils.hasText(observer.timeZone)) {
                    ZoneId.of(observer.timeZone);
                    valid.add(observer);
                }
            }
            return valid;
        } catch (Exception ex) {
            log.warn("Stored sun observers are unreadable: {}", ex.getMessage());
            return List.of();
        }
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
}
