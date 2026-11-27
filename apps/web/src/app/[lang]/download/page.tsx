import { CopyButton } from '@/components/CopyButton';
import { site } from '@/config';
import { fill } from '@/i18n';
import { type LangParams, pageContext } from '@/lib/page';
import { formatBytes, latestForDisplay, packageName, signingCertSha256 } from '@/lib/releases';

export default async function Download({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  const t = d.download;
  const release = latestForDisplay();
  const abiText = (abi: string): [string, string] =>
    abi === 'arm64-v8a' ? [t.arm64_title, t.arm64_hint] : abi === 'armeabi-v7a' ? [t.arm32_title, t.arm32_hint] : [t.other_title, ''];
  const fileName = (url: string) => url.split('/').pop() ?? 'homey.apk';
  const example = release?.apks[0] ? fileName(release.apks[0].url) : 'homey.apk';

  return (
    <>
      <h1>{t.title}</h1>
      <p className="lead">{t.intro}</p>
      <p className="muted">{fill(t.requires, { min: site.minAndroid })}</p>

      {!release ? <div className="notice">{t.none}</div> : null}
      {release?.placeholder ? (
        <div className="notice" data-testid="placeholder-notice">
          {t.placeholder}
        </div>
      ) : null}

      {release ? (
        <>
          <dl className="facts">
            <dt>{t.version}</dt>
            <dd data-testid="version">
              {release.version} ({release.versionCode})
            </dd>
            <dt>{t.released}</dt>
            <dd>{release.date}</dd>
            <dt>{t.package}</dt>
            <dd>
              <code>{packageName}</code>
            </dd>
          </dl>
          {release.notes[lang] ? (
            <p>
              <strong>{t.notes_title}:</strong> {release.notes[lang]}
            </p>
          ) : null}

          <div className="grid">
            {release.apks.map((apk) => {
              const [title, hint] = abiText(apk.abi);
              return (
                <div className="card" key={apk.abi} data-testid={`apk-${apk.abi}`}>
                  <h3>{title}</h3>
                  {hint ? <p className="muted small">{hint}</p> : null}
                  <p className="small">
                    <code>{apk.abi}</code> · {t.size}: {formatBytes(apk.size)}
                  </p>
                  {release.placeholder ? (
                    <span className="btn ghost" aria-disabled="true">
                      {t.button}
                    </span>
                  ) : (
                    <a className="btn" href={apk.url} rel="noopener" download>
                      {t.button}
                    </a>
                  )}
                  <p className="small muted">{t.checksum_title}</p>
                  <div className="checksum">
                    <code data-testid={`sha256-${apk.abi}`}>{apk.sha256}</code>
                    <CopyButton text={apk.sha256} label={t.copy} done={t.copied} />
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : null}

      <h2>{t.checksum_title}</h2>
      <p>{t.checksum_intro}</p>
      <h3>{t.verify_title}</h3>
      <p>{t.verify_android}</p>
      <p>{t.verify_windows}</p>
      <pre>
        <code>{`Get-FileHash .\\${example} -Algorithm SHA256`}</code>
      </pre>
      <p>{t.verify_unix}</p>
      <pre>
        <code>{`sha256sum ${example}      # Linux\nshasum -a 256 ${example}  # macOS`}</code>
      </pre>
      <p>
        <strong>{t.verify_same}</strong>
      </p>

      <h2>{t.cert_title}</h2>
      <p>{t.cert_text}</p>
      {signingCertSha256 ? (
        <div className="checksum">
          <code data-testid="cert-fingerprint">{signingCertSha256}</code>
          <CopyButton text={signingCertSha256} label={t.copy} done={t.copied} />
        </div>
      ) : (
        <p className="muted">{t.cert_pending}</p>
      )}

      <h2>{t.install_title}</h2>
      <ol className="steps">
        <li>{t.install_1}</li>
        <li>{t.install_2}</li>
        <li>{t.install_3}</li>
        <li>{t.install_4}</li>
      </ol>

      <h2>{t.verification_title}</h2>
      <p>{t.verification_text}</p>
    </>
  );
}
