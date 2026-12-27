import {useState, type CSSProperties} from 'react';
import {createPortal} from 'react-dom';
import {videoLink, type VideoLink} from '../../../packages/runtime-common/src/video-links.ts';
import {VideoPlayer} from './editor/VideoPlayer.tsx';
import {Dialog} from './Dialog.tsx';

/** Preview scripts stay disabled. The parent handles local copy and playback actions. */
export function PreviewFrame({src, title, style}: {src: string; title: string; style?: CSSProperties}) {
  const [video, setVideo] = useState<VideoLink>();
  return <><iframe title={title} src={src + (src.includes('?') ? '&' : '?') + 'embedded=1'} sandbox="allow-same-origin" style={style} onLoad={event => {
    event.currentTarget.contentDocument?.addEventListener('click', async click => {
      const player = (click.target as Element)?.closest?.<HTMLButtonElement>('button[data-weava-play]');
      if (player) {
        const link = videoLink(player.dataset.weavaPlay ?? '');
        if (link && link.provider !== 'file') setVideo(link);
        return;
      }
      const button = (click.target as Element)?.closest?.<HTMLButtonElement>('[data-copy-code]');
      if (!button) return;
      const code = button.closest('.code-block')?.querySelector<HTMLElement>('pre[data-code-source]');
      if (!code) return;
      try { await navigator.clipboard.writeText(decodeURIComponent(code.dataset.codeSource!)); button.textContent = '已复制'; }
      catch { button.textContent = '无法复制，请选中代码复制'; }
    });
  }}/>
  {video && createPortal(<Dialog label="视频预览" className="modal video-preview-dialog" onClose={() => setVideo(undefined)}>
    <VideoPlayer src={video.url}>
      <button type="button" data-autofocus onClick={() => setVideo(undefined)}>关闭</button>
    </VideoPlayer>
  </Dialog>, document.body)}
  </>;
}
