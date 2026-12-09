export function shouldShowActivityFooter(pathname: string): boolean {
	return pathname.replace(/\/+$/, '') !== '/settings';
}
