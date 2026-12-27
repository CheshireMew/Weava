import { createPortal } from 'react-dom';
import { Dialog } from '../Dialog.tsx';
import { SnippetsDialog, WritingInsertDialog } from './WritingDialogs.tsx';
import type { MarkdownCommands } from './useMarkdownCommands.ts';

export function MarkdownDialogs({
  commands,
  source,
}: {
  commands: MarkdownCommands;
  source: string;
}) {
  const { link, insert } = commands;
  return (
    <>
      {link &&
        createPortal(
          <Dialog
            label={link.kind === 'video' ? '插入视频' : '插入链接'}
            onClose={commands.closeLink}
          >
            <form
              onSubmit={(event) => {
                event.preventDefault();
                commands.insertLink(commands.url);
              }}
            >
              <h2>{link.kind === 'video' ? '插入视频' : '插入链接'}</h2>
              <label>
                网址
                <input
                  data-autofocus
                  aria-label="链接地址"
                  value={commands.url}
                  onChange={(event) => commands.setUrl(event.target.value)}
                  placeholder={link.kind === 'video' ? '粘贴 YouTube、哔哩哔哩、X 或视频文件链接' : 'https://…'}
                  required
                />
              </label>
              <div className="dialog-actions">
                {link.kind === 'link' && (
                  <button type="button" onClick={commands.chooseContent}>
                    链接到内容
                  </button>
                )}
                <button type="button" onClick={commands.closeLink}>
                  取消
                </button>
                <button type="submit" className="primary">
                  {link.kind === 'video' ? '插入视频' : '插入链接'}
                </button>
              </div>
            </form>
          </Dialog>,
          document.body,
        )}
      {insert?.kind === 'snippets' && (
        <SnippetsDialog onClose={commands.closeInsert} onInsert={commands.insertSnippet} />
      )}
      {insert && insert.kind !== 'snippets' && (
        <WritingInsertDialog
          kind={insert.kind}
          selected={source.slice(insert.selection.start, insert.selection.end)}
          onClose={commands.closeInsert}
          onInsert={commands.insertWriting}
        />
      )}
    </>
  );
}
