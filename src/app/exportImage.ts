import { toPng } from 'html-to-image'
import { savePng } from './files'

// 대시보드 등 임의 DOM 요소를 PNG 로 캡처해 휴대폰 사진 폴더(앱) / 다운로드(웹)로 저장한다.
// pixelRatio 2 로 가독성 확보, 투명 배경 방지를 위해 검은 배경 명시.
// 반환값은 화면에 보여줄 저장 위치 설명.
export async function saveElementAsPng(element: HTMLElement, filename: string): Promise<string> {
  const dataUrl = await toPng(element, {
    pixelRatio: 2,
    backgroundColor: '#000000',
    cacheBust: true,
    // 화면 조작용 버튼(data-capture-exclude)은 이미지에서 뺀다
    filter: (node) => !(node instanceof HTMLElement && node.dataset.captureExclude === 'true'),
  })
  return savePng(dataUrl, filename)
}
