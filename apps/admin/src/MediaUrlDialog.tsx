import { useState } from 'react';
import { mediaKind, normalizeContentUrl, safeContentUrl } from '@weava/contracts';
import type { SelectedMedia, MediaSelectionOptions } from './media-models.ts';
import { Dialog } from './Dialog.tsx';

export function MediaUrlDialog({
  picker,
  finish,
  onClose,
}: {
  picker: MediaSelectionOptions;
  finish: (value: SelectedMedia) => void;
  onClose: () => void;
}) {
  const [address, setAddress] = useState(''),
    [addressError, setAddressError] = useState('');
  return (
    <Dialog label="粘贴媒体网址" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const url = normalizeContentUrl(address);
          if (!safeContentUrl(url, true) || (!/^https?:\/\//i.test(url) && !/^\/(?!\/)/.test(url))) {
            setAddressError('请填写完整的网址，或以 / 开头的站内地址。');
            return;
          }
          try {
            const parsed = new URL(url, window.location.origin);
            const kind = ['image', 'video', 'audio', 'file'].includes(picker.kind ?? '')
              ? (picker.kind as SelectedMedia['kind'])
              : mediaKind(parsed.pathname);
            finish({
              id: '',
              url,
              name: decodeURIComponent(parsed.pathname.split('/').pop() || parsed.hostname),
              kind,
            });
          } catch {
            setAddressError('这个网址无法识别，请检查后重试。');
          }
        }}
      >
        <h2>粘贴媒体网址</h2>
        <label>
          网址
          <input
            data-autofocus
            required
            aria-label="媒体网址"
            value={address}
            onChange={(event) => {
              setAddress(event.target.value);
              setAddressError('');
            }}
            placeholder="https://"
          />
        </label>
        {addressError && (
          <p role="alert" className="error">
            {addressError}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button type="submit">使用此网址</button>
        </div>
      </form>
    </Dialog>
  );
}
