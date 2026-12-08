import { useEffect, useState } from 'react'
import { ApiError } from '../../api'
import { formatDate } from '../../format'
import { useSession } from '../../session'
import { getSignOff, listSignOffs, withdrawSignOff } from '../../signOffApi'
import { SignatureView } from '../../signoff/SignatureView'
import { SignOffItemList } from '../../signoff/SignOffItemList'
import type { SignOff, SignOffDetail } from '../../types'
import { Button, ConfirmDialog, Icon, Modal, Notice, Skeleton, useSnackbar } from '../../ui'
import { joinParts } from './joinParts'
import { SignOffPdfButton, SignOffSelfSign } from './SignOffParts'
import { checkCount, signedLine, signOffPeriod, signOffScope } from './signOffText'
import './signOffs.css'

export interface SignOffListProps {
  /** Changes when a sign-off was prepared elsewhere on the page. */
  version: number
  /** This list changed one: the page may count it. */
  onChanged?: () => void
}

/**
 * The organization's sign-offs, whatever range the report shows: signed ones
 * with their PDF, and open ones whose link still works.
 */
export function SignOffList({ version, onChanged }: SignOffListProps) {
  const { can } = useSession()
  const canAct = can('inspector')
  const snackbar = useSnackbar()
  const [list, setList] = useState<SignOff[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [own, setOwn] = useState(0)
  const [detail, setDetail] = useState<SignOff | null>(null)
  const [signing, setSigning] = useState<SignOff | null>(null)
  const [withdrawing, setWithdrawing] = useState<SignOff | null>(null)
  const [busy, setBusy] = useState(false)
  const [withdrawError, setWithdrawError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    listSignOffs().then(
      (items) => {
        if (cancelled) return
        setList(items)
        setFailed(false)
      },
      () => !cancelled && setFailed(true),
    )
    return () => {
      cancelled = true
    }
  }, [version, own])

  const reload = () => {
    setOwn((v) => v + 1)
    onChanged?.()
  }

  async function withdraw(signOff: SignOff) {
    setBusy(true)
    setWithdrawError(null)
    try {
      await withdrawSignOff(signOff.id)
      setWithdrawing(null)
      snackbar.show('Abnahme zurückgezogen. Der Link gilt nicht mehr.')
      reload()
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setWithdrawing(null)
        snackbar.show('Schon abgenommen, nicht mehr zurückziehbar.')
        reload()
      } else if (err instanceof ApiError && err.status === 404) {
        setWithdrawing(null)
        reload()
      } else {
        setWithdrawError('Nicht zurückgezogen.')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="gear-section" aria-labelledby="signoff-list-title">
      <h2 id="signoff-list-title" className="gear-section-title">
        Abnahmen
        {list && list.length > 0 && <span className="gear-section-count">{list.length}</span>}
      </h2>

      {failed && !list && (
        <Notice variant="warning">
          Abnahmen nicht geladen.{' '}
          <Button variant="text" size="sm" onClick={() => setOwn((v) => v + 1)}>
            Erneut versuchen
          </Button>
        </Notice>
      )}
      {!failed && !list && <Skeleton lines={2} />}
      {list && list.length === 0 && (
        <p className="gear-empty-line">
          {canAct ? 'Noch keine Abnahme. Bereite oben mit „Abnahme“ eine für die Auswahl vor.' : 'Noch keine Abnahme.'}
        </p>
      )}

      {list && list.length > 0 && (
        <ul className="signoff-items" aria-label="Abnahmen, neueste zuerst">
          {list.map((s) => {
            const signed = Boolean(s.signed_at)
            return (
              <li key={s.id} className={signed ? 'signoff-item is-signed' : 'signoff-item'}>
                <button type="button" className="signoff-item-main" onClick={() => setDetail(s)}>
                  <Icon
                    name={signed ? 'verified' : 'pending-actions'}
                    size={20}
                    filled={signed}
                    className={signed ? 'signoff-item-mark gear-ink-success' : 'signoff-item-mark gear-ink-warning'}
                  />
                  <span className="signoff-item-title">
                    {signed ? signedLine(s) : `Offen bis ${formatDate(s.expires_at)}`}
                  </span>
                  {signed && (s.signer_qualification || s.signer_company) && (
                    <span className="signoff-item-sub">{joinParts(s.signer_qualification, s.signer_company)}</span>
                  )}
                  <span className="signoff-item-sub">
                    {joinParts(s.title, signOffPeriod(s), checkCount(s.item_count))}
                  </span>
                  {!signed && <span className="signoff-item-sub">Vorbereitet von {s.created_by_name}</span>}
                </button>
                {(signed || canAct) && (
                  <div className="signoff-item-actions">
                    {signed ? (
                      <SignOffPdfButton signOff={s} label="PDF" variant="text" />
                    ) : (
                      <>
                        <Button variant="text" size="sm" icon="edit-note" onClick={() => setSigning(s)}>
                          Selbst abzeichnen
                        </Button>
                        <Button
                          variant="text"
                          size="sm"
                          icon="close"
                          onClick={() => {
                            setWithdrawError(null)
                            setWithdrawing(s)
                          }}
                        >
                          Zurückziehen
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {detail && <SignOffDetailDialog signOff={detail} onClose={() => setDetail(null)} />}

      {signing && (
        <Modal open title="Selbst abzeichnen" onClose={() => setSigning(null)}>
          <SignOffSelfSign
            signOff={signing}
            onSigned={() => {
              setSigning(null)
              snackbar.show('Abgenommen. Das PDF steht in der Liste.')
              reload()
            }}
            onConflict={reload}
          />
        </Modal>
      )}

      <ConfirmDialog
        open={withdrawing !== null}
        title="Abnahme zurückziehen?"
        confirmLabel="Zurückziehen"
        danger
        busy={busy}
        error={withdrawError}
        onConfirm={() => withdrawing && void withdraw(withdrawing)}
        onCancel={() => setWithdrawing(null)}
      >
        Der Link gilt danach nicht mehr. Die Prüfungen bleiben erhalten.
      </ConfirmDialog>
    </section>
  )
}

/** One sign-off in full: what it covers, the inspections and the signature. */
function SignOffDetailDialog({ signOff, onClose }: { signOff: SignOff; onClose: () => void }) {
  const [detail, setDetail] = useState<SignOffDetail | null>(null)
  const [failed, setFailed] = useState(false)
  const signed = Boolean(signOff.signed_at)

  useEffect(() => {
    let cancelled = false
    getSignOff(signOff.id).then(
      (d) => !cancelled && setDetail(d),
      () => !cancelled && setFailed(true),
    )
    return () => {
      cancelled = true
    }
  }, [signOff.id])

  const shown = detail ?? signOff
  return (
    <Modal
      open
      wide
      title={signOff.title || 'Abnahme'}
      onClose={onClose}
      footer={
        <>
          {signed && <SignOffPdfButton signOff={signOff} variant="tonal" />}
          <Button onClick={onClose}>Schließen</Button>
        </>
      }
    >
      <div className="stack gear-tight">
        <p className="signoff-done">
          <Icon
            name={signed ? 'verified' : 'pending-actions'}
            size={24}
            filled={signed}
            className={signed ? 'gear-ink-success' : 'gear-ink-warning'}
          />
          <span>{signed ? signedLine(shown) : `Offen bis ${formatDate(shown.expires_at)}`}</span>
        </p>
        <dl className="signoff-summary">
          {signed && (shown.signer_qualification || shown.signer_company) && (
            <div>
              <dt>Prüfer</dt>
              <dd>{joinParts(shown.signer_qualification, shown.signer_company)}</dd>
            </div>
          )}
          {signed && shown.signer_place && (
            <div>
              <dt>Ort</dt>
              <dd>{shown.signer_place}</dd>
            </div>
          )}
          <div>
            <dt>Zeitraum</dt>
            <dd>{signOffPeriod(shown)}</dd>
          </div>
          <div>
            <dt>Auswahl</dt>
            <dd>{signOffScope(shown)}</dd>
          </div>
          <div>
            <dt>Vorbereitet</dt>
            <dd>
              {shown.created_by_name}, {formatDate(shown.created_at)}
            </dd>
          </div>
        </dl>
        {failed && <Notice variant="warning">Die Prüfungen der Abnahme sind nicht geladen.</Notice>}
        {!failed && !detail && <Skeleton lines={3} />}
        {detail && (
          <>
            <h3 className="signoff-subtitle">{checkCount(detail.items.length)}</h3>
            <SignOffItemList items={detail.items} />
            {detail.signature && (
              <>
                <h3 className="signoff-subtitle">Unterschrift</h3>
                <SignatureView
                  signature={detail.signature}
                  title={`Unterschrift von ${detail.signer_name ?? 'unbekannt'}`}
                  className="signoff-signature"
                />
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
