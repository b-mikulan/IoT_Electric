package hr.iotelectric.dashboard;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

// Background messages are shown by FCM itself (channel "alarms", data in the
// launch intent's extras). This service covers the foreground and new tokens.
public class AlarmMessagingService extends FirebaseMessagingService {
    static final String CHANNEL_ID = "alarms";

    static void createChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "Alarmi", NotificationManager.IMPORTANCE_HIGH);
        ctx.getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    @Override
    public void onNewToken(@NonNull String token) {
        PushRegistrar.onNewToken(this, token);
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        RemoteMessage.Notification notification = message.getNotification();
        if (notification == null) return;
        int id = (int) System.currentTimeMillis();
        Intent open = new Intent(this, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra("path", message.getData().get("path"))
            .putExtra("origin", message.getData().get("origin"));
        PendingIntent tap = PendingIntent.getActivity(this, id, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_alarm)
            .setContentTitle(notification.getTitle())
            .setContentText(notification.getBody())
            .setStyle(new NotificationCompat.BigTextStyle().bigText(notification.getBody()))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(tap);
        // Dropped by the system when notifications are not allowed.
        getSystemService(NotificationManager.class).notify(id, builder.build());
    }
}
