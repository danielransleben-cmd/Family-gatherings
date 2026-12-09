package com.familygatherings.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://danielransleben-cmd.github.io";
    private static final String PAGE = "/Family-gatherings/";
    private static final int CALENDAR_PERMISSION = 1;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private WebView page;
    private JavaScriptReplyProxy pickerReply;
    private String pickerId;
    private JSONArray chosen;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        page = new WebView(this);
        page.getSettings().setJavaScriptEnabled(true);
        page.getSettings().setDomStorageEnabled(true);
        page.getSettings().setAllowFileAccess(false);
        page.getSettings().setAllowContentAccess(false);
        page.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri target = request.getUrl();
                if (trusted(target)) return false;
                if (request.isForMainFrame() && "https".equals(target.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, target)); }
                    catch (ActivityNotFoundException ignored) {}
                }
                return true;
            }
        });
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(page, "FamilyCalendarNative", Set.of(ORIGIN),
                (view, payload, source, mainFrame, proxy) -> {
                    if (mainFrame && trusted(Uri.parse(view.getUrl() == null ? "" : view.getUrl()))) {
                        receive(payload.getData(), proxy);
                    }
                });
        }
        setContentView(page);
        if (saved == null || page.restoreState(saved) == null) page.loadUrl(ORIGIN + PAGE);
    }

    private static boolean trusted(Uri uri) {
        return "https".equals(uri.getScheme()) && "danielransleben-cmd.github.io".equals(uri.getHost())
            && uri.getPort() == -1 && uri.getEncodedPath() != null && uri.getEncodedPath().startsWith(PAGE);
    }

    private void receive(String raw, JavaScriptReplyProxy proxy) {
        JSONObject message;
        try { message = new JSONObject(raw); }
        catch (Exception malformed) { return; }
        String id = message.optString("id");
        switch (message.optString("action")) {
            case "pick" -> requestCalendars(id, proxy);
            case "connect" -> connect(message, id, proxy);
            case "disconnect" -> {
                CalendarWorker.stop(this, message.optString("key"));
                reply(proxy, id, "ok", true);
            }
            case "clear" -> {
                for (String key : new CalendarStore(this).keys()) CalendarWorker.stop(this, key);
                reply(proxy, id, "ok", true);
            }
            default -> reply(proxy, id, "error", "Unknown calendar action.");
        }
    }

    private void requestCalendars(String id, JavaScriptReplyProxy proxy) {
        if (pickerReply != null) {
            reply(proxy, id, "error", "The calendar picker is already open.");
            return;
        }
        pickerReply = proxy;
        pickerId = id;
        chosen = null;
        if (checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED) showCalendars();
        else requestPermissions(new String[]{Manifest.permission.READ_CALENDAR}, CALENDAR_PERMISSION);
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(request, permissions, grants);
        if (request != CALENDAR_PERMISSION || pickerReply == null) return;
        if (grants.length > 0 && grants[0] == PackageManager.PERMISSION_GRANTED) showCalendars();
        else finishPicker("error", "Allow calendar access in Android settings to connect a phone calendar.");
    }

    private void showCalendars() {
        io.execute(() -> {
            try {
                List<PhoneCalendar.Calendar> calendars = PhoneCalendar.calendars(this);
                runOnUiThread(() -> choose(calendars));
            } catch (Exception unavailable) {
                runOnUiThread(() -> finishPicker("error", "Could not read your phone calendars."));
            }
        });
    }

    private void choose(List<PhoneCalendar.Calendar> calendars) {
        if (isFinishing()) return;
        if (calendars.isEmpty()) {
            finishPicker("error", "No visible phone calendars are available. Check the calendars shown in Samsung Calendar.");
            return;
        }
        String[] names = calendars.stream().map(PhoneCalendar.Calendar::label).toArray(String[]::new);
        boolean[] selected = new boolean[names.length];
        new AlertDialog.Builder(this).setTitle("Choose calendars to sync")
            .setMultiChoiceItems(names, selected, (dialog, position, checked) -> selected[position] = checked)
            .setPositiveButton("Sync selected", (dialog, which) -> {
                chosen = new JSONArray();
                for (int i = 0; i < selected.length; i++) {
                    if (selected[i]) chosen.put(calendars.get(i).id());
                }
                finishPicker("count", chosen.length());
            })
            .setNegativeButton("Cancel", (dialog, which) -> finishPicker("count", 0))
            .setOnCancelListener(dialog -> finishPicker("count", 0))
            .show();
    }

    private void finishPicker(String field, Object value) {
        if (pickerReply != null) reply(pickerReply, pickerId, field, value);
        pickerReply = null;
        pickerId = null;
    }

    private void connect(JSONObject message, String requestId, JavaScriptReplyProxy proxy) {
        JSONArray calendars = chosen;
        chosen = null;
        String token = message.optString("token");
        String key = message.optString("key");
        if (calendars == null || calendars.length() == 0 || !token.matches("[0-9a-f]{64}")
            || !key.matches("[0-9a-f-]{36}:[0-9a-f-]{36}")) {
            reply(proxy, requestId, "error", "Select calendars before connecting.");
            return;
        }
        io.execute(() -> {
            try {
                PhoneCalendar.send(this, token, calendars);
                new CalendarStore(this).save(key, token, calendars);
                CalendarWorker.schedule(this, key);
                runOnUiThread(() -> reply(proxy, requestId, "ok", true));
            } catch (Exception failed) {
                runOnUiThread(() -> reply(proxy, requestId, "error", "Could not sync the selected calendars. Check the internet connection and try again."));
            }
        });
    }

    private static void reply(JavaScriptReplyProxy proxy, String id, String field, Object value) {
        try { proxy.postMessage(new JSONObject().put("id", id).put(field, value).toString()); }
        catch (Exception ignored) { /* The originating page may have closed. */ }
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        page.saveState(state);
        super.onSaveInstanceState(state);
    }

    @Override public void onBackPressed() {
        if (page.canGoBack()) page.goBack();
        else super.onBackPressed();
    }

    @Override protected void onDestroy() {
        io.shutdown();
        super.onDestroy();
    }
}
