import { referralUrl, type ReferralLink } from '@weava/contracts';

function pastedParameters(url: string, current: ReferralLink): Partial<ReferralLink> {
  try {
    const parsed = new URL(url);
    const known = ['ref', 'clacCode', 'channelId', 'referral', 'invite', 'affiliate', 'aff', 'affid'];
    const parameter = known.find(key => parsed.searchParams.has(key));
    if (parameter) return { parameter, code: parsed.searchParams.get(parameter) || current.code };
  } catch { /* Keep the row editable while the URL is being entered. */ }
  return {};
}

export function ReferralLinkSettings({ value = [], onChange }: {
  value: ReferralLink[] | undefined;
  onChange: (rules: ReferralLink[]) => void;
}) {
  const update = (id: string, patch: Partial<ReferralLink>) =>
    onChange(value.map(rule => rule.id === id ? { ...rule, ...patch } : rule));
  return <section className="form-card referral-link-settings">
    <h2>邀请链接</h2>
    <p>填写网站和邀请码，本站链接到该网站的网页时自动附加。粘贴完整邀请链接也可自动填入参数。</p>
    {value.map(rule => <div className="referral-link-setting" key={rule.id}>
      <div className="referral-link-fields">
        <label>网站网址<input type="url" placeholder="https://example.com/?ref=CODE" value={rule.url}
          onChange={event => update(rule.id, { url: event.target.value, ...pastedParameters(event.target.value, rule) })} /></label>
        <label>邀请码<input value={rule.code} onChange={event => update(rule.id, { code: event.target.value })} /></label>
        <label>网址参数<input placeholder="ref" value={rule.parameter} onChange={event => update(rule.id, { parameter: event.target.value })} /></label>
      </div>
      <div className="referral-link-actions">
        <label><input type="checkbox" checked={rule.enabled} onChange={event => update(rule.id, { enabled: event.target.checked })} />启用</label>
        <button type="button" onClick={() => onChange(value.filter(item => item.id !== rule.id))}>移除</button>
      </div>
      {rule.url && rule.parameter && rule.code && <output className="referral-link-preview">{referralUrl(rule.url, [{ ...rule, enabled: true }])}</output>}
    </div>)}
    <button type="button" onClick={() => onChange([...value, { id: crypto.randomUUID(), url: '', parameter: 'ref', code: '', enabled: true }])}>添加邀请链接</button>
  </section>;
}
