import { Capacitor } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'

// 파일 저장·공유. Android WebView 에서는 <a download> 가 동작하지 않으므로 Filesystem/Share 플러그인을 쓴다.
// 저장 위치: 백업은 내부 저장소의 Documents/StockPortfolio/, 이미지는 Pictures/StockPortfolio/
// (파일·갤러리 앱에서 보임, 앱 삭제 후에도 남음).

const FOLDER = 'StockPortfolio'

/** 텍스트 파일을 Documents/StockPortfolio 에 저장. 반환값은 화면에 보여줄 위치 설명. */
export async function saveTextFile(filename: string, text: string, mime = 'application/json'): Promise<string> {
  if (!Capacitor.isNativePlatform()) {
    downloadInBrowser(new Blob([text], { type: mime }), filename)
    return `다운로드 폴더 (${filename})`
  }
  await Filesystem.writeFile({
    path: `${FOLDER}/${filename}`,
    data: text,
    directory: Directory.Documents,
    encoding: Encoding.UTF8,
    recursive: true,
  })
  return `내장 저장소 Documents/${FOLDER}/${filename}`
}

/** 텍스트 파일을 공유 시트로 내보내기 (다른 앱·기기로 옮길 때). */
export async function shareTextFile(filename: string, text: string, title: string): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    downloadInBrowser(new Blob([text], { type: 'application/json' }), filename)
    return
  }
  const written = await Filesystem.writeFile({
    path: filename,
    data: text,
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
  })
  try {
    await Share.share({ title, files: [written.uri] })
  } finally {
    // 공유 시트가 닫히면 임시 파일 삭제 (실패해도 무시 — 캐시 폴더라 OS 가 정리)
    await Filesystem.deleteFile({ path: filename, directory: Directory.Cache }).catch(() => undefined)
  }
}

const IMAGE_FOLDER = `Pictures/${FOLDER}`

/**
 * PNG data URL 을 휴대폰 사진 폴더(Pictures/StockPortfolio)에 저장. 갤러리 앱에 바로 보인다.
 * Filesystem 플러그인이 외부 저장소 쓰기 후 MediaScanner 로 색인하고, Android 10 이하에서는 저장소 권한을 요청한다.
 * 웹에서는 다운로드. 반환값은 화면에 보여줄 위치 설명.
 */
export async function savePng(dataUrl: string, filename: string): Promise<string> {
  if (!Capacitor.isNativePlatform()) {
    const link = document.createElement('a')
    link.download = filename
    link.href = dataUrl
    link.click()
    return `다운로드 폴더 (${filename})`
  }
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
  await Filesystem.writeFile({
    path: `${IMAGE_FOLDER}/${filename}`,
    data: base64,
    directory: Directory.ExternalStorage,
    recursive: true,
  })
  return `갤러리 (${IMAGE_FOLDER}/${filename})`
}

function downloadInBrowser(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.download = filename
  link.href = url
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
