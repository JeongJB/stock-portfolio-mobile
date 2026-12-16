import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getAutoSnapshotEnabled, markBackupDone, restoreUserData, setAutoSnapshotEnabled } from '../api/client'
import { useDst } from '../app/dstContext'
import { formatKstDate } from '../app/format'
import { saveTextFile, shareTextFile } from '../app/files'
import { useToast } from '../app/toastContext'
import { isEncryptedBackup, parseBackup, serializeBackup, toBackupFile } from '../core/backup'
import type { UserData } from '../core/db'
import { deleteKisKeys, getKisKeyStatus, getRuntime, saveKisKeys, testKisConnection } from '../core/runtime'

const cardClass =
  'space-y-3 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900'
const inputClass =
  'w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-800'
const primaryButton =
  'min-h-[44px] rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-400 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300 dark:disabled:bg-slate-600'
const secondaryButton =
  'min-h-[44px] rounded-md border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800'

export function Settings() {
  return (
    <div className="space-y-4">
      <KisKeysCard />
      <BackupCard />
      <RestoreCard />
      <AutoSnapshotCard />
      <SecurityNote />
    </div>
  )
}

function KisKeysCard() {
  const queryClient = useQueryClient()
  const { showToast } = useToast()
  const { dstActive } = useDst()
  const status = useQuery({ queryKey: ['kis-status'], queryFn: getKisKeyStatus })
  const [appKey, setAppKey] = useState('')
  const [appSecret, setAppSecret] = useState('')

  const save = useMutation({
    mutationFn: () => saveKisKeys(appKey, appSecret),
    onSuccess: () => {
      setAppKey('')
      setAppSecret('')
      showToast('KIS API 키를 저장했습니다', 'success')
      void queryClient.invalidateQueries({ queryKey: ['kis-status'] })
      void queryClient.invalidateQueries({ queryKey: ['portfolio'] })
    },
    onError: (e: Error) => showToast(`저장 실패: ${e.message}`, 'error'),
  })

  const test = useMutation({
    mutationFn: () => testKisConnection(dstActive),
    onSuccess: (price) => showToast(`연결 성공 — AAPL 현재가 $${price}`, 'success'),
    onError: (e: Error) => showToast(`연결 실패: ${e.message}`, 'error'),
  })

  const remove = useMutation({
    mutationFn: deleteKisKeys,
    onSuccess: () => {
      showToast('KIS API 키를 삭제했습니다', 'success')
      void queryClient.invalidateQueries({ queryKey: ['kis-status'] })
    },
  })

  const configured = status.data?.configured ?? false

  return (
    <section className={cardClass}>
      <h2 className="text-base font-semibold">한국투자증권 OpenAPI 키</h2>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        시세와 환율 조회에 사용합니다. 키는 이 휴대폰의 암호화된 DB 에만 저장되며 백업 파일에도 포함되지 않습니다.
      </p>
      <p className="text-sm">
        상태:{' '}
        {status.isPending ? (
          '확인 중...'
        ) : configured ? (
          <span className="text-emerald-600 dark:text-emerald-400">설정됨 ({status.data?.appKeyHint})</span>
        ) : (
          <span className="text-rose-600 dark:text-rose-400">미설정</span>
        )}
      </p>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (appKey.trim() && appSecret.trim()) save.mutate()
        }}
      >
        <input
          className={inputClass}
          type="password"
          autoComplete="off"
          placeholder="appkey"
          value={appKey}
          onChange={(e) => setAppKey(e.target.value)}
        />
        <input
          className={inputClass}
          type="password"
          autoComplete="off"
          placeholder="appsecret"
          value={appSecret}
          onChange={(e) => setAppSecret(e.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryButton} disabled={!appKey.trim() || !appSecret.trim() || save.isPending}>
            {configured ? '키 교체' : '키 저장'}
          </button>
          <button type="button" className={secondaryButton} disabled={!configured || test.isPending} onClick={() => test.mutate()}>
            {test.isPending ? '테스트 중...' : '연결 테스트'}
          </button>
          <button
            type="button"
            className={secondaryButton}
            disabled={!configured || remove.isPending}
            onClick={() => {
              if (window.confirm('저장된 KIS API 키를 삭제할까요?')) remove.mutate()
            }}
          >
            키 삭제
          </button>
        </div>
      </form>
    </section>
  )
}

function BackupCard() {
  const { showToast } = useToast()
  const queryClient = useQueryClient()
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)

  async function buildBackupText(): Promise<{ text: string; filename: string }> {
    const { repo } = await getRuntime()
    const data = await repo.exportUserData()
    const text = await serializeBackup(toBackupFile(data, Date.now()), password || undefined)
    const suffix = password ? '-encrypted' : ''
    return { text, filename: `portfolio-backup-${formatKstDate()}${suffix}.json` }
  }

  async function run(action: 'save' | 'share') {
    setBusy(true)
    try {
      const { text, filename } = await buildBackupText()
      if (action === 'save') {
        const where = await saveTextFile(filename, text)
        showToast(`백업 저장 완료: ${where}`, 'success')
      } else {
        await shareTextFile(filename, text, '포트폴리오 백업')
      }
      // 백업 알림 기준 시각 갱신 (공유 시트에서 취소했는지는 알 수 없어 공유도 백업으로 본다)
      await markBackupDone().catch(() => undefined)
      void queryClient.invalidateQueries({ queryKey: ['backup-status'] })
    } catch (e) {
      showToast(`백업 실패: ${e instanceof Error ? e.message : String(e)}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={cardClass}>
      <h2 className="text-base font-semibold">백업 내보내기</h2>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        데이터는 이 휴대폰에만 있습니다. 휴대폰 분실·앱 삭제에 대비해 가끔 백업 파일을 만들어 안전한 곳에 보관하세요.
        거래·스냅샷·종목 분류가 포함되고 KIS 키는 포함되지 않습니다.
      </p>
      <input
        className={inputClass}
        type="password"
        autoComplete="new-password"
        placeholder="백업 비밀번호 (선택 — 입력하면 AES-256 으로 암호화)"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {password === '' && (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          비밀번호 없이 만든 백업은 누구나 열어볼 수 있습니다. 휴대폰 밖으로 옮길 땐 비밀번호를 권장합니다.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryButton} disabled={busy} onClick={() => void run('save')}>
          {busy ? '처리 중...' : '휴대폰에 저장'}
        </button>
        <button type="button" className={secondaryButton} disabled={busy} onClick={() => void run('share')}>
          공유로 내보내기
        </button>
      </div>
    </section>
  )
}

interface PendingRestore {
  data: UserData
  exportedAt: string
  source?: string
}

function RestoreCard() {
  const queryClient = useQueryClient()
  const { showToast } = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const [fileText, setFileText] = useState<string | null>(null)
  const [fileName, setFileName] = useState('')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState<PendingRestore | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const encrypted = fileText != null && isEncryptedBackup(fileText)

  async function onFile(file: File | undefined) {
    setPending(null)
    setError(null)
    setPassword('')
    if (!file) return
    setFileName(file.name)
    const text = await file.text()
    setFileText(text)
    if (!isEncryptedBackup(text)) await inspect(text)
  }

  async function inspect(text: string, pw?: string) {
    setError(null)
    try {
      setPending(await parseBackup(text, pw))
    } catch (e) {
      setPending(null)
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  async function restore() {
    if (!pending) return
    if (!window.confirm('현재 앱의 모든 거래·스냅샷·분류를 백업 내용으로 교체합니다. 계속할까요?')) return
    setBusy(true)
    try {
      await restoreUserData(pending.data)
      await queryClient.invalidateQueries()
      showToast('복원 완료', 'success')
      setPending(null)
      setFileText(null)
      setFileName('')
      if (fileRef.current) fileRef.current.value = ''
    } catch (e) {
      showToast(`복원 실패: ${e instanceof Error ? e.message : String(e)}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={cardClass}>
      <h2 className="text-base font-semibold">백업에서 복원 / AWS 데이터 가져오기</h2>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        이 앱에서 만든 백업 파일, 또는 기존 웹앱(AWS)의 &quot;모바일 앱으로 내보내기&quot; 파일을 선택하세요. 내용을 먼저
        확인한 뒤 교체합니다.
      </p>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="block w-full text-sm"
        onChange={(e) => void onFile(e.target.files?.[0])}
      />
      {encrypted && !pending && (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (fileText) void inspect(fileText, password)
          }}
        >
          <input
            className={`${inputClass} flex-1`}
            type="password"
            placeholder="백업 비밀번호"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button type="submit" className={secondaryButton} disabled={!password}>
            열기
          </button>
        </form>
      )}
      {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
      {pending && (
        <div className="space-y-2 rounded border border-slate-200 p-3 text-sm dark:border-slate-700">
          <p className="font-medium">{fileName}</p>
          <ul className="space-y-0.5 text-xs text-slate-600 dark:text-slate-300">
            <li>출처: {pending.source === 'aws-migration' ? '기존 웹앱(AWS)' : '모바일 앱 백업'}</li>
            <li>만든 시각: {pending.exportedAt ? new Date(pending.exportedAt).toLocaleString('ko-KR') : '알 수 없음'}</li>
            <li>거래 {pending.data.trades.length}건 · 스냅샷 {pending.data.snapshots.length}건 · 보유 종목 {pending.data.state.positions.length}개</li>
            <li>USD 현금 ${Number(pending.data.state.account.cashUsd).toLocaleString('en-US')}</li>
          </ul>
          <button type="button" className={primaryButton} disabled={busy} onClick={() => void restore()}>
            {busy ? '복원 중...' : '이 내용으로 교체'}
          </button>
        </div>
      )}
    </section>
  )
}

function AutoSnapshotCard() {
  const queryClient = useQueryClient()
  const { showToast } = useToast()
  const { data: enabled } = useQuery({ queryKey: ['auto-snapshot'], queryFn: getAutoSnapshotEnabled })
  const toggle = useMutation({
    mutationFn: (next: boolean) => setAutoSnapshotEnabled(next),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['auto-snapshot'] }),
    onError: (e: Error) => showToast(`설정 저장 실패: ${e.message}`, 'error'),
  })
  return (
    <section className={cardClass}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">스냅샷 자동 기록</h2>
        <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="h-5 w-5"
            checked={enabled ?? false}
            disabled={enabled == null || toggle.isPending}
            onChange={(e) => toggle.mutate(e.target.checked)}
          />
          {enabled ? '켜짐' : '꺼짐'}
        </label>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        앱을 열거나 다시 돌아왔을 때 오늘(KST) 스냅샷이 없으면 자동으로 박제합니다. 이미 오늘 스냅샷이 있으면(직접 박제 포함)
        덮어쓰지 않고, 시세를 못 받은 종목이 있으면 평가액이 틀어지므로 다음 기회로 미룹니다.
      </p>
    </section>
  )
}

function SecurityNote() {
  return (
    <section className={`${cardClass} text-xs text-slate-600 dark:text-slate-300`}>
      <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">데이터 보관 방식</h2>
      <ul className="list-disc space-y-1 pl-4">
        <li>모든 데이터는 이 휴대폰 안의 SQLite DB 에 있고, DB 파일은 SQLCipher 로 암호화됩니다 (키는 Android Keystore 보관).</li>
        <li>서버가 없습니다. 외부로 나가는 통신은 시세·환율 조회(한국투자증권, frankfurter.dev)뿐입니다. 종목 코드로 시세만 묻고, 수량·금액·거래 내역은 전송하지 않습니다.</li>
        <li>Android 자동 클라우드 백업은 꺼져 있습니다. 백업은 위의 내보내기로만 만들어집니다.</li>
      </ul>
    </section>
  )
}
