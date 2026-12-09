package com.familygatherings.app;

import android.Manifest;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CalendarContract;
import android.provider.CalendarContract.Calendars;
import android.provider.CalendarContract.Events;
import android.provider.CalendarContract.Instances;
import org.json.JSONArray;
import org.json.JSONObject;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

final class PhoneCalendar {
    private static final String RPC = "https://gxwyupwszbtbcgaagypf.supabase.co/rest/v1/rpc/";
    private static final String PUBLIC_KEY = "sb_publishable_-030BqtHa8I8y3MsO2OVdw_hi4A-BaV";
    record Calendar(long id, String label) {}

    static final class CalendarUnavailable extends Exception {}
    static final class ConnectionExpired extends Exception {}

    static List<Calendar> calendars(Context context) throws CalendarUnavailable {
        if (context.checkSelfPermission(Manifest.permission.READ_CALENDAR) != PackageManager.PERMISSION_GRANTED) {
            throw new CalendarUnavailable();
        }
        List<Calendar> found = new ArrayList<>();
        String[] columns = { Calendars._ID, Calendars.CALENDAR_DISPLAY_NAME, Calendars.ACCOUNT_NAME };
        try (Cursor rows = context.getContentResolver().query(Calendars.CONTENT_URI, columns,
            Calendars.VISIBLE + " = 1", null, Calendars.CALENDAR_DISPLAY_NAME + " ASC")) {
            if (rows == null) throw new CalendarUnavailable();
            while (rows.moveToNext()) {
                String label = rows.getString(1);
                String account = rows.getString(2);
                found.add(new Calendar(rows.getLong(0), label + (account == null || account.equals(label) ? "" : " · " + account)));
            }
        }
        return found;
    }

    static void send(Context context, String token, JSONArray chosen) throws Exception {
        upload("phone_calendar_snapshot", new JSONObject().put("p_token", token)
            .put("p_days", unavailableDays(context, chosen)));
    }

    static void connect(Context context, String pair, String token, JSONArray chosen) throws Exception {
        upload("finish_phone_calendar_handoff", new JSONObject().put("p_pair", pair).put("p_token", token)
            .put("p_days", unavailableDays(context, chosen)));
    }

    private static JSONArray unavailableDays(Context context, JSONArray chosen) throws Exception {
        Set<Long> visible = new HashSet<>();
        for (Calendar calendar : calendars(context)) visible.add(calendar.id());
        if (chosen.length() == 0) throw new CalendarUnavailable();
        for (int i = 0; i < chosen.length(); i++) {
            if (!visible.contains(chosen.getLong(i))) throw new CalendarUnavailable();
        }

        Instant now = Instant.now();
        long start = now.minus(Duration.ofHours(30)).toEpochMilli();
        long end = now.plus(Duration.ofDays(90)).toEpochMilli();
        JSONArray days = new JSONArray();
        for (LocalDate date : collect(context, chosen, start, end)) days.put(date.toString());
        return days;
    }

    private static Set<LocalDate> collect(Context context, JSONArray selected, long start, long end) throws Exception {
        Set<LocalDate> unavailable = new TreeSet<>();
        ZoneId zone = ZoneId.systemDefault();
        String[] marks = new String[selected.length()];
        String[] ids = new String[selected.length()];
        for (int i = 0; i < ids.length; i++) {
            marks[i] = "?";
            ids[i] = Long.toString(selected.getLong(i));
        }
        Uri.Builder uri = Instances.CONTENT_URI.buildUpon();
        // Android stores all-day dates at UTC midnight. Query beyond the local bounds before conversion.
        ContentUris.appendId(uri, start - Duration.ofDays(1).toMillis());
        ContentUris.appendId(uri, end + Duration.ofDays(1).toMillis());
        String[] projection = { Instances.BEGIN, Instances.END, Events.ALL_DAY, Events.AVAILABILITY,
            Events.STATUS, Events.SELF_ATTENDEE_STATUS };
        try (Cursor rows = context.getContentResolver().query(uri.build(), projection,
            Events.CALENDAR_ID + " IN (" + String.join(",", marks) + ")", ids, Instances.BEGIN + " ASC")) {
            if (rows == null) throw new CalendarUnavailable();
            while (rows.moveToNext()) {
                if ((!rows.isNull(3) && rows.getInt(3) == Events.AVAILABILITY_FREE)
                    || (!rows.isNull(4) && rows.getInt(4) == Events.STATUS_CANCELED)
                    || (!rows.isNull(5) && rows.getInt(5) == CalendarContract.Attendees.ATTENDEE_STATUS_DECLINED)) continue;
                long from = rows.getLong(0);
                long to = rows.getLong(1);
                if (rows.getInt(2) != 0) {
                    from = localAllDay(from, zone);
                    to = localAllDay(to, zone);
                }
                from = Math.max(from, start);
                to = Math.min(to, end);
                if (to <= from) continue;
                LocalDate first = Instant.ofEpochMilli(from).atZone(zone).toLocalDate();
                LocalDate last = Instant.ofEpochMilli(to - 1).atZone(zone).toLocalDate();
                for (LocalDate day = first; !day.isAfter(last); day = day.plusDays(1)) unavailable.add(day);
            }
        }
        return unavailable;
    }

    private static long localAllDay(long time, ZoneId zone) {
        return Instant.ofEpochMilli(time).atZone(ZoneOffset.UTC).toLocalDate()
            .atStartOfDay(zone).toInstant().toEpochMilli();
    }

    private static void upload(String endpoint, JSONObject snapshot) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(RPC + endpoint).openConnection();
        connection.setRequestMethod("POST");
        connection.setConnectTimeout(12000);
        connection.setReadTimeout(12000);
        connection.setInstanceFollowRedirects(false);
        connection.setDoOutput(true);
        connection.setRequestProperty("Content-Type", "application/json");
        connection.setRequestProperty("apikey", PUBLIC_KEY);
        try {
            try (var body = connection.getOutputStream()) {
                body.write(snapshot.toString().getBytes(StandardCharsets.UTF_8));
            }
            int status = connection.getResponseCode();
            if (status == 401 || status == 403) throw new ConnectionExpired();
            if (status < 200 || status >= 300) throw new IllegalStateException("Calendar sync request failed.");
        } finally {
            connection.disconnect();
        }
    }
}
