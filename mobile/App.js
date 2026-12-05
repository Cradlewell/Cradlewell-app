// Cradlewell demo inside Expo Go.
// The whole demo (screens, data, photos, font) is bundled into webapp.js, so the app works on its own:
// no PC web server and no browser needed. npm run app rebuilds it on every save (or run npm run build:mobile in the parent folder).
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Linking, Modal, Platform, Pressable, SafeAreaView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import Constants from 'expo-constants';
import * as Print from 'expo-print';
import APP_HTML from './webapp';

// Private origin for the embedded page, so its saved demo data (localStorage) persists between launches.
// ".invalid" is a reserved domain: nothing is ever loaded from it. It is http, not https, because the
// page talks to the Cradlewell server on this PC (http://<PC IP>:5173): an https page may not call an
// http server ("mixed content"), which kept new nurses, experts and photos out of the app.
const BASE_URL = 'http://cradlewell-demo.invalid/';

// The Cradlewell server (npm start, port 5173) runs on the same PC as Expo. Expo Go loaded this app from
// that PC, so it knows the PC's current address: use it, so the app keeps syncing after a Wi-Fi change.
// (Only a plain IP address is used; with a tunnel the address saved at build time is kept.)
const devHost = String(Constants.expoConfig?.hostUri ?? Constants.expoGoConfig?.debuggerHost ?? '').split(':')[0];
const API_SCRIPT = /^\d{1,3}(\.\d{1,3}){3}$/.test(devHost) ? `window.CRADLEWELL_API = 'http://${devHost}:5173'; true;` : 'true;';

export default function App() {
  const web = useRef(null);
  const [meeting, setMeeting] = useState(null); // { url, back }: Join session, shown inside the app

  // Android back button: one page back inside the app (same as the app's own Back arrow).
  // On Home with nowhere to go, the page asks the app to close.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      web.current?.injectJavaScript("if (window.cradlewellBack && !window.cradlewellBack()) window.ReactNativeWebView.postMessage('{\"type\":\"exit\"}'); true;");
      return true;
    });
    return () => sub.remove();
  }, []);

  // Email, phone and other outside links open in their own apps. (Join session uses the meeting view below.)
  const onShouldStart = (req) => {
    const url = req.url;
    if (url.startsWith(BASE_URL) || url.startsWith('about:') || url.startsWith('data:')) return true;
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
    if (msg?.type === 'open' && /^https?:\/\//.test(msg.url ?? '')) setMeeting({ url: msg.url, back: msg.back });
  };

  // Close the meeting and go straight back to the appointment page.
  const closeMeeting = () => {
    if (meeting?.back) web.current?.injectJavaScript(`location.hash = ${JSON.stringify('#' + meeting.back)}; true;`);
    setMeeting(null);
  };
  // Inside the meeting view: web pages stay in the app; other links (meet app, mail, phone) open outside.
  const onMeetingStart = (req) => {
    if (/^(https?|about|data|blob):/.test(req.url)) {
      if (/\/meeting-ended/.test(req.url)) { closeMeeting(); return false; }
      return true;
    }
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
        mixedContentMode="always"
        injectedJavaScriptBeforeContentLoaded={API_SCRIPT}
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        onShouldStartLoadWithRequest={onShouldStart}
        onMessage={onMessage}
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
              mediaCapturePermissionGrantType="grant"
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
