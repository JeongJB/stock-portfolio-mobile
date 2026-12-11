import { toPng } from 'html-to-image'
import { sharePng } from './files'

// 대시보드 등 임의 DOM 요소를 PNG 로 캡처해 공유 시트(앱) / 다운로드(웹)로 내보낸다.
// pixelRatio 2 로 가독성 확보, 투명 배경 방지를 위해 검은 배경 명시.
export async function exportElementAsPng(element: HTMLElement, filename: string): Promise<void> {
  const dataUrl = await toPng(element, {
    pixelRatio: 2,
    backgroundColor: '#000000',
    cacheBust: true,
  })
  await sharePng(dataUrl, filename)
}
