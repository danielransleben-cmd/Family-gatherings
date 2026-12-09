package com.familygatherings.app;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import org.json.JSONObject;
import java.util.concurrent.TimeUnit;

public final class CalendarWorker extends Worker {
    public CalendarWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    static void schedule(Context context, String id) {
        var request = new PeriodicWorkRequest.Builder(CalendarWorker.class, 30, TimeUnit.MINUTES)
            .setInputData(new Data.Builder().putString("connection", id).build())
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build();
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(workName(id), ExistingPeriodicWorkPolicy.UPDATE, request);
    }

    static void stop(Context context, String id) {
        new CalendarStore(context).remove(id);
        WorkManager.getInstance(context).cancelUniqueWork(workName(id));
    }

    private static String workName(String id) { return "calendar-" + id; }

    @NonNull @Override public Result doWork() {
        String id = getInputData().getString("connection");
        if (id == null) return Result.failure();
        CalendarStore store = new CalendarStore(getApplicationContext());
        String attempted = null;
        try {
            JSONObject connection = store.read(id);
            if (connection != null) {
                attempted = connection.getString("token");
                PhoneCalendar.send(getApplicationContext(), attempted, connection.getJSONArray("calendars"));
            }
            return Result.success();
        } catch (PhoneCalendar.ConnectionExpired expired) {
            try {
                JSONObject current = store.read(id);
                if (current != null && current.getString("token").equals(attempted)) stop(getApplicationContext(), id);
            } catch (Exception unavailable) { return Result.retry(); }
            return Result.success();
        } catch (PhoneCalendar.CalendarUnavailable unavailable) {
            return Result.success();
        } catch (Exception failed) {
            return getRunAttemptCount() < 4 ? Result.retry() : Result.success();
        }
    }
}
