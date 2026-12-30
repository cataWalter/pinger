import { Suspense, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, Check, ChevronDown, Download, Eye, EyeOff, LockKeyhole, LogOut, MessageCircleMore, ShieldCheck, Smartphone } from 'lucide-react'
import { AppService } from '../bindings/mychat/desktop'
import { type Verification } from '../bindings/mychat/desktop/models.js'
import { describeError } from './appShared'
import { ErrorNotice } from './ErrorNotice'
import { VerificationDialog } from './appLazyDialogs'

function AuthSide() {
  const { t } = useTranslation()
  return (
    <div className="auth-side" aria-hidden="true">
      <img className="auth-side-mark" src="/pinger.svg" alt="" />
      <div className="auth-side-grid" />
      <div className="auth-side-bottom"><span>PINGER</span><span>{t('auth.clientSubtitle')}</span></div>
    </div>
  )
}

export function BootScreen({ error }: { error: string }) {
  const { t } = useTranslation()
  return (
    <main className="boot-screen">
      <div className={error ? 'boot-loader is-failed' : 'boot-loader'} role="status" aria-label={error ? t('auth.bootFailed') : t('auth.bootLoading')}>
        <span className="boot-ping" aria-hidden="true" />
        <span className="boot-ping boot-ping-late" aria-hidden="true" />
        <span className="boot-orbit" aria-hidden="true" />
        <span className="boot-mark" aria-hidden="true"><MessageCircleMore size={26} /></span>
      </div>
      <span className="boot-wordmark">Pinger</span>
      {error && <ErrorNotice message={error} />}
    </main>
  )
}

type SignInScreenProps = {
  homeserver: string
  setHomeserver: (value: string) => void
  username: string
  setUsername: (value: string) => void
  password: string
  setPassword: (value: string) => void
  error: string
  setError: (value: string) => void
  busy: boolean
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}

export function SignInScreen({ homeserver, setHomeserver, username, setUsername, password, setPassword, error, setError, busy, onSubmit }: SignInScreenProps) {
  const { t } = useTranslation()
  const [passwordVisible, setPasswordVisible] = useState(false)
  return (
    <main className="auth-screen auth-screen-signin">
      <section className="auth-panel" aria-labelledby="auth-title">
        <div className="auth-brand">
          <img className="brand-glyph" src="/pinger.svg" alt="" />
          <span>Pinger</span>
        </div>
        <div className="auth-heading">
          <span className="eyebrow">{t('auth.matrixAccount')}</span>
          <h1 id="auth-title">{t('auth.signInTitle')}</h1>
          <p>{t('auth.signInSubtitle')}</p>
        </div>
        <form className="auth-form" onSubmit={onSubmit}>
          <div className="auth-homeserver">
            <label htmlFor="login-homeserver"><span>{t('auth.homeserver')}</span></label>
            <button className="auth-helper-button auth-homeserver-shortcut" type="button" disabled={busy} onClick={() => setHomeserver('https://matrix.beeper.com/')}><Check size={13} />{t('auth.useBeeper')}</button>
            <input id="login-homeserver" value={homeserver} onChange={(event) => setHomeserver(event.target.value)} type="url" autoComplete="url" spellCheck={false} autoCorrect="off" autoCapitalize="off" required />
          </div>
          <label>
            <span>{t('auth.username')}</span>
            <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} autoCorrect="off" required />
          </label>
          <div className="auth-password-field">
            <label htmlFor="login-password">{t('auth.password')}</label>
            <div className="auth-password-control">
              <input id="login-password" value={password} onChange={(event) => setPassword(event.target.value)} type={passwordVisible ? 'text' : 'password'} autoComplete="current-password" required />
              <button className="icon-button" type="button" aria-controls="login-password" aria-label={passwordVisible ? t('auth.hidePassword') : t('auth.showPassword')} title={passwordVisible ? t('auth.hidePassword') : t('auth.showPassword')} onClick={() => setPasswordVisible((visible) => !visible)}>
                {passwordVisible ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
              </button>
            </div>
          </div>
          {error && <ErrorNotice message={error} onDismiss={() => setError('')} />}
          <button className="primary-button auth-submit" type="submit" disabled={busy}>
            {busy ? t('auth.connecting') : t('auth.continue')}
            {!busy && <ArrowDown className="button-arrow" size={17} />}
          </button>
        </form>
        <details className="beeper-onboarding">
          <summary><span>{t('auth.beeperSummary')}</span><ChevronDown size={16} /></summary>
          <ol>
            <li><strong>{t('auth.beeperStep1Title')}</strong><p>{t('auth.beeperStep1Body')}</p></li>
            <li><strong>{t('auth.beeperStep2Title')}</strong><p>{t('auth.beeperStep2Body')}</p></li>
            <li><strong>{t('auth.beeperStep3Title')}</strong><p>{t('auth.beeperStep3BodyPrefix')} <code>https://matrix.beeper.com/</code>{t('auth.beeperStep3BodyMiddle')} <code>@your_user:beeper.com</code>{t('auth.beeperStep3BodySuffix')}</p></li>
          </ol>
          <button className="auth-helper-button" type="button" disabled={busy} onClick={() => {
            setError('')
            void AppService.OpenExternalURL('https://www.beeper.com/download').catch((openError) => setError(describeError(openError)))
          }}><Download size={15} />{t('auth.downloadBeeper')}</button>
        </details>
        <div className="auth-footnote"><LockKeyhole size={14} /><span>{t('auth.localKeysFootnote')}</span></div>
      </section>
      <AuthSide />
    </main>
  )
}

type DeviceVerificationScreenProps = {
  recoveryKey: string
  setRecoveryKey: (value: string) => void
  error: string
  busy: boolean
  verification?: Verification | null
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  onVerifyWithDevice?: () => void
  onContinueUnverified?: () => void
  onLogout?: () => void
}

export function DeviceVerificationScreen({
  recoveryKey,
  setRecoveryKey,
  error,
  busy,
  verification,
  onSubmit,
  onVerifyWithDevice,
  onContinueUnverified,
  onLogout,
}: DeviceVerificationScreenProps) {
  const { t } = useTranslation()
  return (
    <main className="auth-screen">
      <section className="auth-panel" aria-labelledby="verify-title">
        <div className="auth-brand">
          <img className="brand-glyph" src="/pinger.svg" alt="" />
          <span>Pinger</span>
        </div>
        <div className="auth-heading">
          <span className="eyebrow">{t('auth.encryptionSetup')}</span>
          <h1 id="verify-title">{t('auth.verifyTitle')}</h1>
          <p>{t('auth.verifySubtitle')}</p>
        </div>
        <form className="auth-form" onSubmit={onSubmit}>
          <label>
            <span>{t('auth.recoveryKeyLabel')}</span>
            <input value={recoveryKey} onChange={(event) => setRecoveryKey(event.target.value)} type="password" autoComplete="off" required />
          </label>
          {error && <ErrorNotice message={error} />}
          <button className="primary-button auth-submit" type="submit" disabled={busy}>
            {busy ? t('auth.verifying') : t('auth.verifyDevice')}
            {!busy && <ShieldCheck size={17} />}
          </button>
        </form>
        {(onVerifyWithDevice || onContinueUnverified || onLogout) && (
          <div className="auth-escape-actions">
            {onVerifyWithDevice && (
              <button className="auth-helper-button" type="button" disabled={busy} onClick={onVerifyWithDevice}>
                <Smartphone size={15} />{t('auth.verifyWithAnotherDevice')}
              </button>
            )}
            {onContinueUnverified && (
              <button className="auth-helper-button" type="button" disabled={busy} onClick={onContinueUnverified}>
                {t('auth.continueWithoutVerifying')}
              </button>
            )}
            {onLogout && (
              <button className="auth-helper-button" type="button" disabled={busy} onClick={onLogout}>
                <LogOut size={15} />{t('auth.logOut')}
              </button>
            )}
          </div>
        )}
        <div className="auth-footnote"><LockKeyhole size={14} /><span>{t('auth.verifyFootnote')}</span></div>
      </section>
      <AuthSide />
      {verification && <Suspense fallback={null}><VerificationDialog key={verification.transactionId} verification={verification} /></Suspense>}
    </main>
  )
}
