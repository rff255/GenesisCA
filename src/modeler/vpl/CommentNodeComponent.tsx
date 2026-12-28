import { memo, useState } from 'react';
import { useReactFlow } from '@xyflow/react';
import type { NodeProps } from '@xyflow/react';
import { CommentBox } from './CommentBox';

/** A comment on a rule graph. */
function CommentNodeInner({ id, data, selected }: NodeProps) {
  const { updateNodeData } = useReactFlow();
  const autoEdit = !!data.autoEdit;
  const [editing, setEditing] = useState(autoEdit);
  return (
    <CommentBox
      text={(data.text as string) || ''} color={(data.color as string) || undefined} selected={!!selected}
      editing={editing} setEditing={setEditing} selectAll={autoEdit}
      // One-shot — clear so it never persists into a saved graph.
      onFocused={() => { if (autoEdit) updateNodeData(id, { ...data, autoEdit: undefined }); }}
      onText={text => updateNodeData(id, { ...data, text })}
      onColor={color => updateNodeData(id, { ...data, color })}
      onResizeEnd={r => updateNodeData(id, { ...data, width: r.w, height: r.h })}
    />
  );
}

export const CommentNodeComponent = memo(CommentNodeInner);
