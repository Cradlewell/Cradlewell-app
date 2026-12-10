// Cradlewell demo inside Expo Go.
// The whole demo (screens, data, photos, font) is bundled into webapp.js, so the app works on its own:
// no PC web server and no browser needed. npm run app rebuilds it on every save (or run npm run build:mobile in the parent folder).
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Linking, Modal, Platform, Pressable, SafeAreaView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import Constants from 'expo-constants';
import * as Print from 'expo-print';
import * as Location from 'expo-location';
import * as WebBrowser from 'expo-web-browser';
import * as ExpoLinking from 'expo-linking';
import APP_HTML from './webapp';

// Where the Cradlewell server is.
// - Release (Play Store / App Store): app.json "extra.apiUrl", which must be https. Everything is then
//   encrypted, and plain http is never used (phones block it in store builds anyway).
// - Development in Expo Go: the server on this PC (npm start, port 5173), over the local Wi-Fi.
//   Expo Go loaded the app from that PC, so it knows the PC's current address.
const RELEASE_API = /^https:\/\/[\w.:-]+$/.test(Constants.expoConfig?.extra?.apiUrl ?? '') ? Constants.expoConfig.extra.apiUrl : null;
const devHost = String(Constants.expoConfig?.hostUri ?? Constants.expoGoConfig?.debuggerHost ?? '').split(':')[0];
const DEV_API = __DEV__ && /^\d{1,3}(\.\d{1,3}){3}$/.test(devHost) ? `http://${devHost}:5173` : null;
const API = RELEASE_API ?? DEV_API;
// CRADLEWELL_DEV: only a development build may use a plain-http server address built into the page (scripts/build-mobile.mjs).
const API_SCRIPT = `window.CRADLEWELL_DEV = ${__DEV__ ? 'true' : 'false'};${API ? ` window.CRADLEWELL_API = ${JSON.stringify(API)};` : ''} true;`;
// Private origin for the embedded page, so its saved data (localStorage) persists between launches.
// ".invalid" is a reserved domain: nothing is ever loaded from it. Only the development server is http,
// and an https page may not call an http server ("mixed content"), so the page is http only then.
const SECURE = !DEV_API || !!RELEASE_API;
const BASE_URL = SECURE ? 'https://cradlewell-app.invalid/' : 'http://cradlewell-demo.invalid/';

// Session links that may open inside the app (with camera and microphone): video-call sites only, over https.
const MEETING_HOSTS = /^https:\/\/(meet\.google\.com|([\w-]+\.)?cal\.com|([\w-]+\.)?cal\.video)(\/|$)/i;

export default function App() {
  const web = useRef(null);
  const [meeting, setMeeting] = useState(null); // { url, back }: Join session, shown inside the app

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

  // Email, phone and other outside links open in their own apps. (Join session uses the meeting view below.)
  const onShouldStart = (req) => {
    const url = req.url;
    if (url.startsWith(BASE_URL) || url.startsWith('about:') || url.startsWith('data:')) return true;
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
    if (msg?.type === 'google' && typeof msg.url === 'string' && API && msg.url.startsWith(`${API}/api/app/google/start?`)) google(msg.url);
    if (msg?.type === 'open' && typeof msg.url === 'string') {
      if (MEETING_HOSTS.test(msg.url)) setMeeting({ url: msg.url, back: msg.back });
      else if (/^https:\/\//.test(msg.url)) Linking.openURL(msg.url).catch(() => {}); // any other link: the phone's browser, no camera
    }
  };

  // Continue with Google: the phone's own sign-in browser (Google does not allow sign-in inside an app's web
  // view). The server sends the answer straight back to this app's link, so only this app receives it.
  const google = async (url) => {
    const ret = ExpoLinking.createURL('auth');
    let ticket = 'failed';
    try {
      const r = await WebBrowser.openAuthSessionAsync(`${url}&ret=${encodeURIComponent(ret)}`, ret);
      if (r.type === 'success') ticket = new URL(r.url).searchParams.get('ticket') ?? 'failed';
      else return; // closed by the person: stay on the sign-in page
    } catch { /* show the "did not work" message */ }
    web.current?.injectJavaScript(`location.hash = ${JSON.stringify(`#/auth/google/${ticket}`)}; true;`);
  };

  // "Use my current location" on the address forms: asks for permission, then sends the position to the page.
  const locating = useRef(false);
  const locate = async () => {
    if (locating.current) return; // a second tap while the first is still running
    locating.current = true;
    let answer;
    try {
      const { status, canAskAgain } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        answer = { error: 'Location permission is off. Allow location for this app in Settings, or type the address.' };
        if (!canAskAgain) Linking.openSettings().catch(() => {}); // the phone will not ask again: open the app's settings
      }
      else {
        const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        answer = { lat: coords.latitude, lng: coords.longitude };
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
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />
      <WebView
        ref={web}
        source={{ html: APP_HTML, baseUrl: BASE_URL }}
        style={styles.web}
        originWhitelist={['*']}
        mixedContentMode={SECURE ? 'never' : 'always'}
        injectedJavaScriptBeforeContentLoaded={API_SCRIPT}
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        onShouldStartLoadWithRequest={onShouldStart}
        onMessage={onMessage}
        onRenderProcessGone={() => web.current?.reload()}
        onContentProcessDidTerminate={() => web.current?.reload()}
        startInLoadingState
        renderLoading={() => (
          <View style={styles.loading}><ActivityIndicator size="large" color="#5878DF" /></View>
        )}
        bounces={false}
        overScrollMode="never"
        textZoom={100}
      />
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
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FFFFFF', paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight : 0 },
  web: { flex: 1, backgroundColor: '#F9FAFC' },
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#E3E6EF' },
  barTitle: { flex: 1, fontSize: 16, fontWeight: '600', color: '#242833' },
  close: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, backgroundColor: '#EBEEF7' },
  closeText: { color: '#5878DF', fontWeight: '600' },
  loading: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F9FAFC' },
});
