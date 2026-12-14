// Contract Room tags contain the database identity and the event sequence.
// Never mix a restored room's proposal with the previous room's baseline.
export function sameRoom(a,b) {
  const prefix = tag => tag.slice(0,tag.lastIndexOf('.'));
  return a.includes('.') && prefix(a) === prefix(b);
}

// The only event a conditional write could have created follows its original head.
// A content match cannot identify a user. Several people may share one role.
export async function reconcile(draft, {data,tag}, loadRevision) {
  const {current,decision,events} = data;
  const unchanged = draft.tag === tag;
  const revision = draft.revision;
  const proposal = draft.kind === 'submitted';
  if (!sameRoom(draft.tag,tag)) return {reuse:false, message:'The room changed. Copy any text you need and reload this tab.'};

  const eligible = proposal || (decision === 'submitted' &&
    (draft.kind === 'changes_requested' || (unchanged && current.report.status === 'clear')));
  if (draft.outcome === 'unknown') {
    if (unchanged) return {reuse:eligible, message:'No new event yet. The original request may still finish.'};
    const next = events.find(event => event.seq === draft.seq + 1);
    if (!next) return {reuse:false, message:'The next event is outside recent activity. The save is unconfirmed.'};
    if (next.kind === draft.kind) {
      if (proposal && next.revision === revision + 1) {
        const saved = next.revision === current.id ? current : await loadRevision(next.revision);
        if (saved.parent === revision && JSON.stringify(saved.spec) === JSON.stringify(JSON.parse(draft.text))) {
          return {reuse:false, message:'Revision ' + saved.id + ' matches the proposal. Its author cannot be confirmed.'};
        }
      }
      if (!proposal && next.revision === revision && next.note === draft.text.trim()) {
        return {reuse:false, message:'Activity shows a matching decision. Its author cannot be confirmed.'};
      }
    }
  }
  const result = draft.outcome === 'unknown' ? 'A different event was recorded.' :
    draft.outcome === 'rejected' ? 'The save was rejected.' : 'Draft kept in this tab.';
  const advice = draft.kind === 'approved' && !unchanged ? ' Review the latest proposal before starting a new approval.' :
    proposal && current.id !== revision ? ' Compare Documents before reusing the full proposal. Changes are not merged.' : '';
  return {reuse:eligible, message:result + advice};
}
