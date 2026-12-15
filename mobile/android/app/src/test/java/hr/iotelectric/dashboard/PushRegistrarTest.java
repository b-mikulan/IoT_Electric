package hr.iotelectric.dashboard;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class PushRegistrarTest {
    private static final String ORIGIN = "https://iot.example";

    @Test
    public void registersOnlyOnSignedInPagesOfTheSavedOrigin() {
        assertTrue(PushRegistrar.isRegistrationPage(ORIGIN, ORIGIN + "/"));
        assertTrue(PushRegistrar.isRegistrationPage(ORIGIN, ORIGIN + "/trends.html#alarmi"));
        assertFalse(PushRegistrar.isRegistrationPage(ORIGIN, ORIGIN + "/login"));
        assertFalse(PushRegistrar.isRegistrationPage(ORIGIN, ORIGIN + "/login?next=/"));
        assertFalse(PushRegistrar.isRegistrationPage(ORIGIN, ORIGIN + "/setup-password"));
        assertFalse(PushRegistrar.isRegistrationPage(ORIGIN, "https://iot.example.evil/"));
        assertFalse(PushRegistrar.isRegistrationPage(ORIGIN, "https://localhost/"));
        assertFalse(PushRegistrar.isRegistrationPage("", ORIGIN + "/"));
        assertFalse(PushRegistrar.isRegistrationPage(ORIGIN, null));
    }

    @Test
    public void keepsOnlyTheSavedServerInTheApp() {
        assertTrue(PushRegistrar.isOnServer(ORIGIN, ORIGIN));
        assertTrue(PushRegistrar.isOnServer(ORIGIN, ORIGIN + "/login?next=/"));
        assertTrue(PushRegistrar.isOnServer(ORIGIN, ORIGIN + "?x=1"));
        assertFalse(PushRegistrar.isOnServer(ORIGIN, "https://iot.example.evil/"));
        assertFalse(PushRegistrar.isOnServer(ORIGIN, "https://iot.example:8443/"));
        assertFalse(PushRegistrar.isOnServer(ORIGIN, "http://iot.example/"));
        assertFalse(PushRegistrar.isOnServer(ORIGIN, "https://iot.example@evil.example/"));
        assertFalse(PushRegistrar.isOnServer("", ORIGIN + "/"));
        assertFalse(PushRegistrar.isOnServer(ORIGIN, null));
    }

    @Test
    public void readsTheSessionCookieByName() {
        assertEquals("abc", PushRegistrar.sessionValue("theme=dark; iot_dashboard_session=abc; x=1"));
        assertEquals("abc", PushRegistrar.sessionValue("iot_dashboard_session=abc"));
        assertNull(PushRegistrar.sessionValue("iot_dashboard_session="));
        assertNull(PushRegistrar.sessionValue("other_iot_dashboard_session=abc"));
        assertNull(PushRegistrar.sessionValue(null));
    }

    @Test
    public void opensOnlyRelativePathsOnTheSavedOrigin() {
        assertEquals(ORIGIN + "/trends.html#alarmi", PushRegistrar.notificationUrl(ORIGIN, "/trends.html#alarmi"));
        assertNull(PushRegistrar.notificationUrl(ORIGIN, "//evil.example/"));
        assertNull(PushRegistrar.notificationUrl(ORIGIN, "https://evil.example/"));
        assertNull(PushRegistrar.notificationUrl(ORIGIN, "javascript:alert(1)"));
        assertNull(PushRegistrar.notificationUrl(ORIGIN, null));
        assertNull(PushRegistrar.notificationUrl("", "/trends.html"));
    }

    @Test
    public void aNotificationFromAnotherServerIsNotOpenedHere() {
        assertFalse(PushRegistrar.isOtherServer(ORIGIN, ORIGIN));
        assertTrue(PushRegistrar.isOtherServer(ORIGIN, "https://other.example"));
        // Sent by a server that predates the origin field.
        assertFalse(PushRegistrar.isOtherServer(ORIGIN, null));
        assertFalse(PushRegistrar.isOtherServer(ORIGIN, ""));
    }

    @Test
    public void aPendingTargetCountsAsOpenWhateverItsFragment() {
        assertTrue(PushRegistrar.samePage(ORIGIN + "/trends.html#alarmi", ORIGIN + "/trends.html"));
        assertTrue(PushRegistrar.samePage(ORIGIN + "/trends.html#alarmi", ORIGIN + "/trends.html#alarmi"));
        assertFalse(PushRegistrar.samePage(ORIGIN + "/trends.html#alarmi", ORIGIN + "/"));
    }
}
