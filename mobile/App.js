// Cradlewell demo inside Expo Go.
// The whole demo (screens, data, photos, font) is bundled into webapp.js, so the app works on its own:
// no PC web server and no browser needed. npm run app rebuilds it on every save (or run npm run build:mobile in the parent folder).
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, BackHandler, Easing, Image, Linking, Modal, Platform, Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
// Keeps every screen (the payment page too) clear of the status bar and the phone's own bottom buttons:
// newer Android phones draw apps behind them, and React Native's SafeAreaView only does this on iPhone.
import { SafeAreaProvider, SafeAreaView, initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import * as Print from 'expo-print';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import * as SplashScreen from 'expo-splash-screen';
import APP_HTML from './webapp';

// Where the Cradlewell server is.
// - Release (Play Store / App Store): app.json "extra.apiUrl", which must be https. Everything is then
//   encrypted, and plain http is never used (phones block it in store builds anyway).
// - Development in Expo Go: the server on this PC (npm start, port 5173), over the local Wi-Fi.
//   Expo Go loaded the app from that PC, so it knows the PC's current address.
const RELEASE_API = /^https:\/\/[\w.:-]+$/.test(Constants.expoConfig?.extra?.apiUrl ?? '') ? Constants.expoConfig.extra.apiUrl : null;
const devHost = String(Constants.expoConfig?.hostUri ?? Constants.expoGoConfig?.debuggerHost ?? '').split(':')[0];
const DEV_API = __DEV__ && /^\d{1,3}(\.\d{1,3}){3}$/.test(devHost) ? `http://${devHost}:5173` : null;
// Development keeps using this PC even when app.json has the live address.
const API = __DEV__ ? DEV_API ?? RELEASE_API : RELEASE_API;
// CRADLEWELL_DEV: only a development build may use a plain-http server address built into the page (scripts/build-mobile.mjs).
// CRADLEWELL_RELEASE: a store build, which never opens the offline demo.
const API_SCRIPT = `window.CRADLEWELL_DEV = ${__DEV__ ? 'true' : 'false'}; window.CRADLEWELL_RELEASE = ${__DEV__ ? 'false' : 'true'};${API ? ` window.CRADLEWELL_API = ${JSON.stringify(API)};` : ''} true;`;
// The address the embedded page runs at (its origin): its saved data (localStorage) persists between launches.
// A store build runs it at the live website's address (app.json "extra.pageUrl", else the server's address):
// Razorpay takes payments only from a website registered with it, and Google Maps keys are limited to the website.
// Nothing is loaded from there: the page is built into the app. Development uses a private ".invalid" address
// (a reserved domain); only the development server is http, and an https page may not call an http server.
const SECURE = !DEV_API || !!RELEASE_API;
const PAGE_URL = /^https:\/\/[\w.-]+\/$/.test(Constants.expoConfig?.extra?.pageUrl ?? '') ? Constants.expoConfig.extra.pageUrl : RELEASE_API && `${RELEASE_API}/`;
const BASE_URL = !SECURE ? 'http://cradlewell-demo.invalid/' : (!__DEV__ && PAGE_URL) || 'https://cradlewell-app.invalid/';

// The sign-in is also kept in the phone's own secure storage. Android writes the page's storage (localStorage) to
// the phone a few seconds late, and an app that is swiped away loses what was not written yet, so families had to
// sign in again every time they opened the app. The page tells the app whenever it signs in or out (src/store.js);
// when the app opens, a sign-in the page lost is put back before the page starts.
const SIGN_IN_KEY = 'cradlewell_session';
const restoreScript = (saved) => (saved
  ? `try { if (!localStorage.getItem('cradlewell:session')) localStorage.setItem('cradlewell:session', ${JSON.stringify(saved)}); } catch (e) {} true;`
  : '');

// Push alerts (store and development builds; Expo Go on Android cannot receive them). While the app is open the
// family sees the alert in the app's own list, so the phone shows no banner then.
const EXPO_GO = Constants.appOwnership === 'expo';
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false }),
});
// Asks permission (Android 13 and later show the prompt only once a channel exists) and answers the phone's Expo push
// token, or null: no permission, Expo Go, or no EAS project yet (the first eas build adds extra.eas.projectId).
async function pushToken() {
  if (EXPO_GO) return null;
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', { name: 'Care updates', importance: Notifications.AndroidImportance.HIGH });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') ({ status } = await Notifications.requestPermissionsAsync());
    if (status !== 'granted') return null;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) return null;
    return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  } catch { return null; }
}

// Session links that may open inside the app (with camera and microphone): video-call sites only, over https.
// The splash, drawn by the app itself so it never waits for the page (which loads behind it):
// - the phone's own start-up screen (app.json: brand blue, white logo; Android always shows one) for a moment,
// - then the app's splash over the whole screen: the brand gradient, the same logo in the same place, "Cradlewell /
//   Your comfort is our care" rising in under it, then "Loading with care",
// - then, once the page is ready (and the splash has had its time), it fades straight into the page's first screen.
// The pictures are the website's splash (src/ui/splash.js), which the page does not show inside the app.
SplashScreen.preventAutoHideAsync().catch(() => {});
const hideStartup = () => SplashScreen.hideAsync().catch(() => {});
setTimeout(hideStartup, 8000);
// The logo alone: the phone's own start-up screen (about 0.3 s). Then, as soon as the app's splash is up:
const WORD_AT = 0; // the name rises in under the logo
const LOADING_AT = 500; // "Loading with care"
const SPLASH_MIN = 1500; // this screen stays 1.5 s, or as long as the page still needs
function Startup({ opacity }) {
  const insets = useSafeAreaInsets();
  const bg = useRef(new Animated.Value(0)).current;
  const word = useRef(new Animated.Value(0)).current;
  const loading = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(bg, { toValue: 1, duration: 250, useNativeDriver: true }).start();
    Animated.timing(word, { toValue: 1, duration: 450, delay: WORD_AT, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    Animated.timing(loading, { toValue: 1, duration: 400, delay: LOADING_AT, useNativeDriver: true }).start();
  }, []);
  return (
    <Animated.View style={[styles.startup, { opacity }]} pointerEvents="none">
      <Animated.Image source={require('./assets/splash-bg.jpg')} style={[styles.startupBg, { opacity: bg }]} resizeMode="cover" fadeDuration={0} />
      <Animated.Image source={require('./assets/splash-word.png')} fadeDuration={0}
        style={[styles.startupWord, { opacity: word, transform: [{ translateY: word.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }] }]} />
      {/* The logo last, so it is always drawn on top, in the exact place of the phone's start-up screen. */}
      <Image source={require('./assets/splash-logo.png')} style={styles.startupLogo} fadeDuration={0} onLoad={hideStartup} onError={hideStartup} />
      <Animated.View style={[styles.startupLoading, { bottom: 92 + insets.bottom, opacity: loading }]}>
        <ActivityIndicator color="#FFFFFF" size={28} />
        <Text style={styles.startupLoadingText}>Loading with care</Text>
      </Animated.View>
    </Animated.View>
  );
}

const MEETING_HOSTS = /^https:\/\/(meet\.google\.com|([\w-]+\.)?cal\.com|([\w-]+\.)?cal\.video)(\/|$)/i;

export default function App() {
  const web = useRef(null);
  const [meeting, setMeeting] = useState(null); // { url, back }: Join session, shown inside the app
  // The saved sign-in: undefined while it is being read (the page waits), then the saved text or null.
  const [signIn, setSignIn] = useState(undefined);
  // True while the splash shows: the top bar is blue too.
  const [starting, setStarting] = useState(true);
  // The splash (Startup) on top of everything until the page is ready and the splash has had its time (12 s at most).
  const [cover, setCover] = useState(true);
  const fade = useRef(new Animated.Value(1)).current;
  const shownAt = useRef(Date.now());
  const uncover = useRef(false);
  const dropCover = () => {
    if (uncover.current) return;
    uncover.current = true;
    hideStartup();
    setStarting(false);
    Animated.timing(fade, { toValue: 0, duration: 300, useNativeDriver: true }).start(() => setCover(false));
  };
  useEffect(() => { const t = setTimeout(dropCover, 12000); return () => clearTimeout(t); }, []);
  // The page has loaded: give it a moment to draw its first screen, and the splash the rest of its time.
  const pageLoaded = () => setTimeout(dropCover, Math.max(300, SPLASH_MIN - (Date.now() - shownAt.current)));
  useEffect(() => {
    SecureStore.getItemAsync(SIGN_IN_KEY).then((v) => setSignIn(v ?? null), () => setSignIn(null));
  }, []);
  const keepSignIn = (value) => {
    const v = typeof value === 'string' && value.length < 2000 ? value : null;
    setSignIn(v); // also what a reload of the page (onRenderProcessGone) gets back
    (v ? SecureStore.setItemAsync(SIGN_IN_KEY, v) : SecureStore.deleteItemAsync(SIGN_IN_KEY)).catch(() => {});
  };

  // Android back button: one page back inside the app (same as the app's own Back arrow).
  // On Home with nowhere to go, the page asks the app to close.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      // If the page is not ready (or broke), Back still closes the app instead of doing nothing.
      web.current?.injectJavaScript("if (!window.cradlewellBack || !window.cradlewellBack()) window.ReactNativeWebView.postMessage('{\"type\":\"exit\"}'); true;");
      return true;
    });
    return () => sub.remove();
  }, []);

  // Tapping an alert opens the app on the screen it is about (its link, e.g. /home or /chat/...). A tap that started
  // the app waits until the page is ready (it asks for push after sign-in, see onMessage).
  const pendingLink = useRef(null);
  const openLink = (link) => {
    if (typeof link !== 'string' || !link.startsWith('/')) return;
    if (web.current) web.current.injectJavaScript(`location.hash = ${JSON.stringify('#' + link)}; true;`);
  };
  useEffect(() => {
    if (EXPO_GO) return undefined;
    Notifications.getLastNotificationResponseAsync().then((r) => { pendingLink.current = r?.notification.request.content.data?.link ?? null; }).catch(() => {});
    const sub = Notifications.addNotificationResponseReceivedListener((r) => openLink(r.notification.request.content.data?.link));
    return () => sub.remove();
  }, []);

  // Email, phone and other outside links open in their own apps. (Join session uses the meeting view below.)
  const onShouldStart = (req) => {
    const url = req.url;
    // The page itself (and its own #/screens) only: any other page of the website opens in the phone's browser.
    if (url === BASE_URL || url.startsWith(`${BASE_URL}#`) || url.startsWith('about:') || url.startsWith('data:')) return true;
    // Razorpay Checkout: its own pages and frames (and the bank's card check inside them) stay in the app.
    // UPI links (upi://, a payment app) are not web pages and open that app below.
    if (/^https:\/\/([\w-]+\.)*razorpay\.com\//.test(url) || (req.isTopFrame === false && url.startsWith('https://'))) return true;
    Linking.openURL(url).catch(() => {});
    return false;
  };

  // The page asks to print (receipt): the WebView cannot print, so the phone's print screen is opened
  // here. It also offers "Save as PDF".
  const onMessage = (e) => {
    let msg;
    try { msg = JSON.parse(e.nativeEvent.data); } catch { return; }
    if (msg?.type === 'print' && typeof msg.html === 'string') Print.printAsync({ html: msg.html }).catch(() => {});
    if (msg?.type === 'exit') BackHandler.exitApp();
    if (msg?.type === 'locate') locate();
    if (msg?.type === 'session') keepSignIn(msg.session);
    // Signed in: the page asks for this phone's push token, to register it for this family.
    if (msg?.type === 'push') {
      pushToken().then((token) => web.current?.injectJavaScript(`window.cradlewellPush && window.cradlewellPush(${JSON.stringify(token)}); true;`));
      if (pendingLink.current) { openLink(pendingLink.current); pendingLink.current = null; }
    }
    if (msg?.type === 'open' && typeof msg.url === 'string') {
      if (MEETING_HOSTS.test(msg.url)) setMeeting({ url: msg.url, back: msg.back });
      else if (/^https:\/\//.test(msg.url)) Linking.openURL(msg.url).catch(() => {}); // any other link: the phone's browser, no camera
    }
  };

  // "Use my current location" on the address forms: asks for permission, then sends the position to the page.
  // The phone's first answer is often a rough network position (100 m or more): it listens to the GPS for up to 15
  // seconds and keeps the most exact reading, stopping as soon as one is within 20 m.
  const bestFix = () => new Promise((done) => {
    let best = null, sub = null, over = false;
    const finish = () => { if (over) return; over = true; clearTimeout(timer); sub?.remove(); done(best); };
    const timer = setTimeout(finish, 15000);
    Location.watchPositionAsync({ accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0 }, (p) => {
      if (!best || (p.coords.accuracy ?? 1e9) < (best.coords.accuracy ?? 1e9)) best = p;
      if ((p.coords.accuracy ?? 1e9) <= 20) finish();
    }).then((s) => { sub = s; if (over) s.remove(); }, finish);
  });
  const locating = useRef(false);
  const locate = async () => {
    if (locating.current) return; // a second tap while the first is still running
    locating.current = true;
    let answer;
    try {
      let perm = await Location.requestForegroundPermissionsAsync();
      // Android 12+: "Approximate" only. Asking again shows the phone's own "Change to precise location?" box.
      if (perm.status === 'granted' && Platform.OS === 'android' && perm.android?.accuracy === 'coarse') perm = await Location.requestForegroundPermissionsAsync();
      const { status, canAskAgain } = perm;
      if (status !== 'granted') {
        answer = { error: 'Location permission is off. Allow location for this app in Settings, or type the address.' };
        if (!canAskAgain) Linking.openSettings().catch(() => {}); // the phone will not ask again: open the app's settings
      }
      else {
        // Android: location turned off asks the phone's own "Turn on location?" box first.
        if (Platform.OS === 'android') await Location.enableNetworkProviderAsync().catch(() => {});
        const fix = (await bestFix()) ?? await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Highest });
        const { coords } = fix;
        answer = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy ?? null, // metres: large = approximate only
          approximate: Platform.OS === 'android' && perm.android?.accuracy === 'coarse' };
      }
    } catch {
      answer = { error: 'Could not get your location. Turn on location (GPS) and try again.' };
    }
    locating.current = false;
    web.current?.injectJavaScript(`window.cradlewellLocated && window.cradlewellLocated(${JSON.stringify(answer)}); true;`);
  };

  // Close the meeting and go straight back to the appointment page.
  const closeMeeting = () => {
    if (meeting?.back) web.current?.injectJavaScript(`location.hash = ${JSON.stringify('#' + meeting.back)}; true;`);
    setMeeting(null);
  };
  // Inside the meeting view (which may use the camera): only the video-call sites and Google's sign-in page stay
  // in the app. Every other page or link (another website, the Meet app, mail, phone) opens outside.
  // Frames inside a call page (isTopFrame false, iOS) do not replace the page and are left to load.
  const onMeetingStart = (req) => {
    if (/^https:\/\/[^/]+\/.*meeting-ended/.test(req.url)) { closeMeeting(); return false; }
    if (req.isTopFrame === false || /^(about|data|blob):/.test(req.url) || MEETING_HOSTS.test(req.url) || /^https:\/\/accounts\.google\.com\//.test(req.url)) return true;
    Linking.openURL(req.url).catch(() => {});
    return false;
  };

  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
    <SafeAreaView style={[styles.safe, starting && styles.blue]}>
      <StatusBar barStyle={starting ? 'light-content' : 'dark-content'} backgroundColor={starting ? '#6488FF' : '#FFFFFF'} />
      {signIn !== undefined && (
      <WebView
        ref={web}
        source={{ html: APP_HTML, baseUrl: BASE_URL }}
        style={styles.web}
        originWhitelist={['*']}
        mixedContentMode={SECURE ? 'never' : 'always'}
        injectedJavaScriptBeforeContentLoaded={API_SCRIPT + restoreScript(signIn)}
        javaScriptEnabled
        domStorageEnabled
        allowsInlineMediaPlayback
        allowsFullscreenVideo
        mediaPlaybackRequiresUserAction={false}
        setSupportMultipleWindows={false}
        onShouldStartLoadWithRequest={onShouldStart}
        onMessage={onMessage}
        onRenderProcessGone={() => web.current?.reload()}
        onContentProcessDidTerminate={() => web.current?.reload()}
        onLoadEnd={pageLoaded}
        bounces={false}
        overScrollMode="never"
        textZoom={100}
      />
      )}
      <Modal visible={!!meeting} animationType="slide" onRequestClose={closeMeeting}>
        <SafeAreaView style={styles.safe}>
          <View style={styles.bar}>
            <Text style={styles.barTitle}>Session</Text>
            <Pressable onPress={closeMeeting} style={styles.close} accessibilityRole="button"><Text style={styles.closeText}>Close</Text></Pressable>
          </View>
          {meeting && (
            <WebView
              source={{ uri: meeting.url }}
              style={styles.web}
              javaScriptEnabled
              domStorageEnabled
              allowsInlineMediaPlayback
              mediaPlaybackRequiresUserAction={false}
              mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"
              setSupportMultipleWindows={false}
              onShouldStartLoadWithRequest={onMeetingStart}
              startInLoadingState
              renderLoading={() => (
                <View style={styles.loading}><ActivityIndicator size="large" color="#5878DF" /></View>
              )}
            />
          )}
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
    {cover && <Startup opacity={fade} />}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FFFFFF' },
  web: { flex: 1, backgroundColor: '#6488FF' }, // blue behind the page while it starts (it draws its blue splash first)
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#E3E6EF' },
  barTitle: { flex: 1, fontSize: 16, fontWeight: '600', color: '#242833' },
  close: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, backgroundColor: '#EBEEF7' },
  closeText: { color: '#5878DF', fontWeight: '600' },
  startup: { ...StyleSheet.absoluteFillObject, backgroundColor: '#6488FF', alignItems: 'center', justifyContent: 'center' }, // same blue as the start-up screen and the page's splash
  startupBg: { ...StyleSheet.absoluteFillObject, width: '100%', height: '100%' },
  // The logo in the exact middle of the screen (where the phone's start-up screen draws it), 112 x 113 like the website's.
  startupLogo: { position: 'absolute', top: '50%', left: '50%', width: 112, height: 113, marginTop: -56.5, marginLeft: -56, zIndex: 2, elevation: 2 },
  startupWord: { position: 'absolute', top: '50%', marginTop: 57, width: 240, height: 80, zIndex: 1 }, // the name, 13 dp under the logo
  startupLoading: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 12 },
  startupLoadingText: { color: 'rgba(255,255,255,0.92)', fontSize: 16, fontWeight: '500' },
  blue: { flex: 1, backgroundColor: '#6488FF' },
  loading: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F9FAFC' },
});
