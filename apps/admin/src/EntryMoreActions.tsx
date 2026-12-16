import type {EntryMoreActionsModel} from './content-models.ts';

export function EntryMoreActions({model}:{model:EntryMoreActionsModel}) {
  const {record,withdraw}=model;
  if (!record) return null;
  return <div className="entry-more-actions">

        <button
          onClick={() => { void model.exportContent().catch(error => model.setError(error.message)); }}
        >
          导出内容
        </button>
        {(record.published??record.value.status === 'published') && <button
          onClick={()=>{ void withdraw().catch(error => model.setError(error.message)); }}
        >
          撤下为草稿
        </button>}
  </div>;
}
