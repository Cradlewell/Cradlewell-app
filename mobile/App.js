// Cradlewell demo inside Expo Go.
// The whole demo (screens, data, photos, font) is bundled into webapp.js, so the app works on its own:
// no PC web server and no browser needed. Rebuild after changing the demo: npm run build:mobile (in the parent folder).
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Linking, Platform, SafeAreaView, StatusBar, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import APP_HTML from './webapp';

// Private origin for the embedded page, so its saved demo data (localStorage) persists between launches.
// ".invalid" is a reserved domain: nothing is ever loaded from it. It is http, not https, because the
// page talks to the Cradlewell server on this PC (http://<PC IP>:5173): an https page may not call an
// http server ("mixed content"), which kept new nurses, experts and photos out of the app.
const BASE_URL = 'http://cradlewell-demo.invalid/';

export default function App() {
  const web = useRef(null);
  const [canGoBack, setCanGoBack] = useState(false);

  // Android back button moves back inside the app first.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack) { web.current?.goBack(); return true; }
      return false;
    });
    return () => sub.remove();
  }, [canGoBack]);

  // Google Meet, email and other outside links open in their own apps.
  const onShouldStart = (req) => {
    const url = req.url;
    if (url.startsWith(BASE_URL) || url.startsWith('about:') || url.startsWith('data:')) return true;
    Linking.openURL(url).catch(() => {});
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
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        onShouldStartLoadWithRequest={onShouldStart}
        onNavigationStateChange={(s) => setCanGoBack(s.canGoBack)}
        startInLoadingState
        renderLoading={() => (
          <View style={styles.loading}><ActivityIndicator size="large" color="#79549E" /></View>
        )}
        bounces={false}
        overScrollMode="never"
        textZoom={100}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FFFFFF', paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight : 0 },
  web: { flex: 1, backgroundColor: '#FAF9FC' },
  loading: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FAF9FC' },
});
