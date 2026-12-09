package com.familygatherings.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import org.json.JSONArray;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class CalendarConnectActivity extends Activity {
    private static final int CALENDAR_PERMISSION = 1;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private String pairCode;
    private String uploadToken;
    private TextView message;
    private Button chooseButton;
    private Button returnButton;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        Uri link = getIntent().getData();
        if (Intent.ACTION_VIEW.equals(getIntent().getAction()) && link != null
            && "familygatherings".equals(link.getScheme()) && "calendar-sync".equals(link.getAuthority())
            && "/connect".equals(link.getEncodedPath())) {
            pairCode = link.getQueryParameter("pair");
        }
        if (pairCode == null || !pairCode.matches("[0-9a-f]{64}")) {
            if (Intent.ACTION_MAIN.equals(getIntent().getAction())) {
                showSetupInstructions();
            } else finish();
            return;
        }
        uploadToken = state == null ? (UUID.randomUUID().toString() + UUID.randomUUID()).replace("-", "")
            : state.getString("uploadToken");

        int padding = Math.round(getResources().getDisplayMetrics().density * 24);
        LinearLayout screen = new LinearLayout(this);
        screen.setOrientation(LinearLayout.VERTICAL);
        screen.setPadding(padding, padding, padding, padding);
        TextView heading = new TextView(this);
        heading.setText("Sync phone calendar");
        heading.setTextSize(24);
        message = new TextView(this);
        message.setText("Choose the calendars to use for your availability. Family Gatherings receives only unavailable dates.");
        chooseButton = new Button(this);
        chooseButton.setText("Choose calendars");
        chooseButton.setOnClickListener(view -> requestCalendarAccess());
        returnButton = new Button(this);
        returnButton.setText("Return to Family Gatherings");
        returnButton.setOnClickListener(view -> finish());
        screen.addView(heading);
        screen.addView(message);
        screen.addView(chooseButton);
        screen.addView(returnButton);
        setContentView(screen);
    }

    private void showSetupInstructions() {
        new AlertDialog.Builder(this).setTitle("Family Gatherings Calendar Helper")
            .setMessage("Open Family Gatherings using your usual icon. In Account, choose Calendar sync, then Sync phone calendar.")
            .setPositiveButton("Done", (dialog, which) -> finish())
            .setOnCancelListener(dialog -> finish())
            .show();
    }

    private void requestCalendarAccess() {
        if (checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED) showCalendars();
        else requestPermissions(new String[]{Manifest.permission.READ_CALENDAR}, CALENDAR_PERMISSION);
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(request, permissions, grants);
        if (request != CALENDAR_PERMISSION) return;
        if (grants.length > 0 && grants[0] == PackageManager.PERMISSION_GRANTED) showCalendars();
        else message.setText("Allow calendar access in Android settings, then try again.");
    }

    private void showCalendars() {
        chooseButton.setEnabled(false);
        io.execute(() -> {
            try {
                List<PhoneCalendar.Calendar> calendars = PhoneCalendar.calendars(this);
                runOnUiThread(() -> choose(calendars));
            } catch (Exception unavailable) {
                runOnUiThread(() -> report("Could not read your phone calendars.", true));
            }
        });
    }

    private void choose(List<PhoneCalendar.Calendar> calendars) {
        if (isFinishing() || isDestroyed()) return;
        chooseButton.setEnabled(true);
        if (calendars.isEmpty()) {
            report("No visible calendars were found. In Samsung Calendar, check which calendars are shown.", true);
            return;
        }
        String[] labels = calendars.stream().map(PhoneCalendar.Calendar::label).toArray(String[]::new);
        boolean[] selected = new boolean[labels.length];
        new AlertDialog.Builder(this).setTitle("Choose calendars to sync")
            .setMultiChoiceItems(labels, selected, (dialog, index, checked) -> selected[index] = checked)
            .setPositiveButton("Sync selected", (dialog, which) -> {
                JSONArray chosen = new JSONArray();
                for (int i = 0; i < selected.length; i++) {
                    if (selected[i]) chosen.put(calendars.get(i).id());
                }
                if (chosen.length() == 0) report("Select at least one calendar and try again.", true);
                else sync(chosen);
            })
            .setNegativeButton("Cancel", null)
            .show();
    }

    private void sync(JSONArray calendars) {
        report("Syncing your unavailable dates…", false);
        returnButton.setEnabled(false);
        io.execute(() -> {
            try {
                PhoneCalendar.connect(this, pairCode, uploadToken, calendars);
                String key = "handoff-" + uploadToken.substring(0, 32);
                new CalendarStore(this).save(key, uploadToken, calendars);
                CalendarWorker.schedule(this, key);
                runOnUiThread(() -> report("Phone calendar connected. You can see your unavailable dates under My schedule.", false));
            } catch (PhoneCalendar.ConnectionExpired expired) {
                runOnUiThread(() -> report("This connection link expired. Return to Family Gatherings and start sync again.", false));
            } catch (Exception failed) {
                runOnUiThread(() -> report("Calendar sync could not finish. Check your connection and try again.", true));
            }
        });
    }

    private void report(String text, boolean canChoose) {
        if (isFinishing() || isDestroyed()) return;
        message.setText(text);
        chooseButton.setEnabled(canChoose);
        returnButton.setEnabled(true);
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        state.putString("uploadToken", uploadToken);
        super.onSaveInstanceState(state);
    }

    @Override protected void onDestroy() {
        io.shutdown();
        super.onDestroy();
    }
}
