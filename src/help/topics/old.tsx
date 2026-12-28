import type { Topic } from '../kit';
import { OldHelp } from '../OldHelp';

export const oldHelp: Topic = { id: 'old', title: 'Everything else (old text)', lead: 'The pages that are not rewritten yet.', body: () => <OldHelp /> };
