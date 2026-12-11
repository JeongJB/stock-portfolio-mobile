import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'io.github.jeongjb.stockportfolio',
  appName: 'Stock Portfolio',
  webDir: 'dist',
  android: {
    // 릴리스 빌드에서 WebView 원격 디버깅(chrome://inspect) 차단
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    SystemBars: {
      insetsHandling: 'css',
      initialViewportFitValueHint: 'cover',
    },
    CapacitorSQLite: {
      // SQLCipher 로 DB 파일 암호화. passphrase 는 플러그인이 Android Keystore 기반 저장소에 보관.
      androidIsEncryption: true,
      androidBiometric: { biometricAuth: false, biometricTitle: '', biometricSubTitle: '' },
    },
  },
}

export default config
