/** Keep related controls together visually and give the group its parent's accessible name. */
export function createSettingGroup(container: HTMLElement, name: string): HTMLElement {
	const group = container.createDiv({ cls: 'dynamic-lock-setting-group' });
	group.setAttribute('role', 'group');
	group.setAttribute('aria-label', name);
	return group;
}
