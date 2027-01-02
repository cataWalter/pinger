#import <AppKit/AppKit.h>

// pingerSetWindowAppearance pins the window to the named NSAppearance, or returns it to the system appearance when the name is empty.
// Call it on the main thread.
void pingerSetWindowAppearance(void *nsWindow, const char *appearanceName) {
	NSWindow *window = (__bridge NSWindow *)nsWindow;
	if (window == nil) {
		return;
	}
	NSAppearance *appearance = nil;
	if (appearanceName != NULL && appearanceName[0] != '\0') {
		appearance = [NSAppearance appearanceNamed:[NSString stringWithUTF8String:appearanceName]];
	}
	[window setAppearance:appearance];
}
