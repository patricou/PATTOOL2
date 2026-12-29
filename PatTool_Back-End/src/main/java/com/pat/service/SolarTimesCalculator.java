package com.pat.service;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;

/**
 * Sunrise and sunset for one civil date at a geographic observer.
 * NOAA solar equations, with horizon dip from observer elevation and the
 * standard −0.833° zenith (refraction plus solar radius).
 */
public final class SolarTimesCalculator {

    private static final double EARTH_RADIUS_M = 6_371_000d;
    private static final double ZENITH_DEG = 90.833d;

    private SolarTimesCalculator() {
    }

    public record SunDayTimes(Instant sunrise, Instant sunset) {
        public boolean complete() {
            return sunrise != null && sunset != null && sunset.isAfter(sunrise);
        }

        public Integer dayLengthSec() {
            if (!complete()) {
                return null;
            }
            return (int) Math.round((sunset.toEpochMilli() - sunrise.toEpochMilli()) / 1000d);
        }
    }

    public static SunDayTimes forDate(LocalDate date, double lat, double lon, double altitudeM, ZoneId zone) {
        Instant sunrise = event(date, lat, lon, altitudeM, zone, true);
        Instant sunset = event(date, lat, lon, altitudeM, zone, false);
        return new SunDayTimes(sunrise, sunset);
    }

    private static Instant event(LocalDate date, double lat, double lon, double altitudeM, ZoneId zone, boolean sunrise) {
        double jd = julianDay(date);
        double t = (jd - 2451545d) / 36525d;
        double eqTime = equationOfTimeMinutes(t);
        double decl = sunDeclinationDeg(t);
        double dip = horizonDipDeg(altitudeM);
        double zenith = ZENITH_DEG + dip;
        Double hourAngle = hourAngleDeg(lat, decl, zenith, sunrise);
        if (hourAngle == null) {
            return null;
        }
        double utcMinutes = 720d - 4d * (lon + hourAngle) - eqTime;
        return utcMinutesToInstant(date, utcMinutes, zone);
    }

    /** Minutes of clock offset of true solar time versus mean solar time. */
    private static double equationOfTimeMinutes(double t) {
        double epsilon = obliquityCorrectionDeg(t);
        double l0 = geomMeanLongSunDeg(t);
        double e = eccentricityEarthOrbit(t);
        double m = geomMeanAnomalySunDeg(t);
        double y = Math.tan(Math.toRadians(epsilon) / 2d);
        y *= y;
        double sin2l0 = Math.sin(2d * Math.toRadians(l0));
        double sinm = Math.sin(Math.toRadians(m));
        double cos2l0 = Math.cos(2d * Math.toRadians(l0));
        double sin4l0 = Math.sin(4d * Math.toRadians(l0));
        double sin2m = Math.sin(2d * Math.toRadians(m));
        double eq = y * sin2l0 - 2d * e * sinm + 4d * e * y * sinm * cos2l0
                - 0.5d * y * y * sin4l0 - 1.25d * e * e * sin2m;
        return 4d * Math.toDegrees(eq);
    }

    private static double sunDeclinationDeg(double t) {
        double epsilon = obliquityCorrectionDeg(t);
        double lambda = sunApparentLongDeg(t);
        double sint = Math.sin(Math.toRadians(epsilon)) * Math.sin(Math.toRadians(lambda));
        return Math.toDegrees(Math.asin(sint));
    }

    private static Double hourAngleDeg(double lat, double decl, double zenith, boolean sunrise) {
        double latRad = Math.toRadians(lat);
        double declRad = Math.toRadians(decl);
        double cosHa = (Math.cos(Math.toRadians(zenith)) / (Math.cos(latRad) * Math.cos(declRad)))
                - Math.tan(latRad) * Math.tan(declRad);
        if (cosHa > 1d || cosHa < -1d) {
            return null;
        }
        double ha = Math.toDegrees(Math.acos(cosHa));
        return sunrise ? ha : -ha;
    }

    private static double horizonDipDeg(double altitudeM) {
        if (!Double.isFinite(altitudeM) || altitudeM <= 0d) {
            return 0d;
        }
        double ratio = EARTH_RADIUS_M / (EARTH_RADIUS_M + altitudeM);
        if (ratio >= 1d) {
            return 0d;
        }
        return Math.toDegrees(Math.acos(ratio));
    }

    private static Instant utcMinutesToInstant(LocalDate date, double utcMinutes, ZoneId zone) {
        double minutes = utcMinutes;
        LocalDate utcDate = date;
        while (minutes < 0d) {
            minutes += 1440d;
            utcDate = utcDate.minusDays(1);
        }
        while (minutes >= 1440d) {
            minutes -= 1440d;
            utcDate = utcDate.plusDays(1);
        }
        int totalSeconds = (int) Math.round(minutes * 60d);
        if (totalSeconds >= 86400) {
            totalSeconds -= 86400;
            utcDate = utcDate.plusDays(1);
        }
        int hour = totalSeconds / 3600;
        int minute = (totalSeconds % 3600) / 60;
        int second = totalSeconds % 60;
        ZonedDateTime utc = utcDate.atTime(hour, minute, second).atZone(ZoneId.of("UTC"));
        return utc.toInstant();
    }

    private static double julianDay(LocalDate date) {
        int year = date.getYear();
        int month = date.getMonthValue();
        int day = date.getDayOfMonth();
        if (month <= 2) {
            year -= 1;
            month += 12;
        }
        int a = year / 100;
        int b = 2 - a + a / 4;
        return Math.floor(365.25d * (year + 4716)) + Math.floor(30.6001d * (month + 1)) + day + b - 1524.5d;
    }

    private static double geomMeanLongSunDeg(double t) {
        double l0 = 280.46646d + t * (36000.76983d + 0.0003032d * t);
        return normalizeDegrees(l0);
    }

    private static double geomMeanAnomalySunDeg(double t) {
        return 357.52911d + t * (35999.05029d - 0.0001537d * t);
    }

    private static double eccentricityEarthOrbit(double t) {
        return 0.016708634d - t * (0.000042037d + 0.0000001267d * t);
    }

    private static double sunEqOfCenterDeg(double t) {
        double m = Math.toRadians(geomMeanAnomalySunDeg(t));
        return Math.sin(m) * (1.914602d - t * (0.004817d + 0.000014d * t))
                + Math.sin(2d * m) * (0.019993d - 0.000101d * t)
                + Math.sin(3d * m) * 0.000289d;
    }

    private static double sunTrueLongDeg(double t) {
        return geomMeanLongSunDeg(t) + sunEqOfCenterDeg(t);
    }

    private static double sunApparentLongDeg(double t) {
        double omega = 125.04d - 1934.136d * t;
        return sunTrueLongDeg(t) - 0.00569d - 0.00478d * Math.sin(Math.toRadians(omega));
    }

    private static double meanObliquityOfEclipticDeg(double t) {
        double seconds = 21.448d - t * (46.815d + t * (0.00059d - t * 0.001813d));
        return 23d + (26d + seconds / 60d) / 60d;
    }

    private static double obliquityCorrectionDeg(double t) {
        double omega = 125.04d - 1934.136d * t;
        return meanObliquityOfEclipticDeg(t) + 0.00256d * Math.cos(Math.toRadians(omega));
    }

    private static double normalizeDegrees(double value) {
        double result = value % 360d;
        return result < 0d ? result + 360d : result;
    }
}
