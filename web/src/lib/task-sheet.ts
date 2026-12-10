// Task detail sheet: recorded in history with shallow routing, so the back button closes the sheet first;
// clicking a parent or subtask inside pushes another layer and back pops one level at a time. The sheet state is not kept across a reload, but the standalone /task/:id page still opens directly.
import { pushState } from '$app/navigation';
import { page } from '$app/state';

export function openTask(id: string) {
	if (page.state.taskSheet === id) return;
	pushState('', { ...page.state, taskSheet: id });
}

export function closeTask() {
	if (page.state.taskSheet) history.back();
}
