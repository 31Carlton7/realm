// Temporary (tmp/speed-rail-wheel, tmp/speed-right-pane-report): real AppKit scroll events posted inside Electron's own process, so a
// wheel goes through NSWindow's hit test as a trackpad's does. CDP's mouseWheel skips AppKit.
//   clang -bundle -undefined dynamic_lookup -fobjc-arc -framework AppKit -o wheel.node wheel-poster.m
// In main: const w = require(".../wheel.node"); w.install(); w.post(win.getNativeWindowHandle(), x, y, dy, phase, momentum, via)
#import <AppKit/AppKit.h>
#import <objc/message.h>
#import <objc/runtime.h>

typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_callback_info__ *napi_callback_info;
typedef int napi_status;
typedef napi_value (*napi_callback)(napi_env, napi_callback_info);
extern napi_status napi_create_function(napi_env, const char *, size_t, napi_callback, void *, napi_value *);
extern napi_status napi_set_named_property(napi_env, napi_value, const char *, napi_value);
extern napi_status napi_get_cb_info(napi_env, napi_callback_info, size_t *, napi_value *, napi_value *, void **);
extern napi_status napi_get_value_double(napi_env, napi_value, double *);
extern napi_status napi_get_buffer_info(napi_env, napi_value, void **, size_t *);
extern napi_status napi_create_string_utf8(napi_env, const char *, size_t, napi_value *);

static NSMutableDictionary<NSString *, NSNumber *> *received;
static NSMutableDictionary<NSString *, NSValue *> *originals;

static napi_value str(napi_env env, NSString *s) {
  napi_value v;
  napi_create_string_utf8(env, s.UTF8String, (size_t)-1, &v);
  return v;
}
static NSString *json(id o) {
  return [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:o options:0 error:nil] encoding:NSUTF8StringEncoding];
}

// Counts each scrollWheel: a class receives, then runs its own. Classes that only inherit the method
// get one added that calls the inherited one, so a count is never taken twice for one event.
static void countScrolls(NSString *name) {
  Class cls = NSClassFromString(name);
  if (!cls || originals[name]) return;
  SEL sel = @selector(scrollWheel:);
  Method m = class_getInstanceMethod(cls, sel);
  if (!m) return;
  IMP inherited = method_getImplementation(m);
  originals[name] = [NSValue valueWithPointer:inherited];
  IMP mine = imp_implementationWithBlock(^(id self, NSEvent *e) {
    // "current": the event is NSApp.currentEvent, which is what BridgedContentView's hitTest reads to
    // hand a scroll over a drag region to itself rather than to nothing.
    NSString *key = [NSString stringWithFormat:@"%@<-%@%@", name, NSStringFromClass([self class]), NSApp.currentEvent == e ? @" current" : @""];
    received[key] = @(received[key].intValue + 1);
    ((void (*)(id, SEL, NSEvent *))inherited)(self, sel, e);
  });
  if (!class_addMethod(cls, sel, mine, method_getTypeEncoding(m))) method_setImplementation(m, mine);
}

static napi_value Install(napi_env env, napi_callback_info info) {
  received = [NSMutableDictionary new];
  originals = originals ?: [NSMutableDictionary new];
  for (NSString *n in @[ @"BridgedContentView", @"RenderWidgetHostViewCocoa", @"WebContentsViewCocoa", @"NSThemeFrame", @"NSView" ]) countScrolls(n);
  return str(env, json(originals.allKeys));
}

static napi_value Counts(napi_env env, napi_callback_info info) {
  NSDictionary *out = [received copy] ?: @{};
  [received removeAllObjects];
  return str(env, json(out));
}

static NSString *chain(NSView *v) {
  NSMutableArray *names = [NSMutableArray new];
  for (; v; v = v.superview) [names addObject:NSStringFromClass([v class])];
  return [names componentsJoinedByString:@"<"];
}

// post(handle, x, y, dy, phase, momentum, via, lines, dx): (x, y) in CSS px from the content view's top left;
// dy in px (or in lines when `lines` is 1, as a mouse's wheel sends), negative scrolls the content up as a
// finger moving up does. phase/momentum are CGScrollPhase / CGMomentumScrollPhase values, 0 for neither.
// via: 0 [NSApp sendEvent:], what the run loop calls with each event it takes; 1 [NSApp postEvent:atStart:];
// 2 [NSWindow sendEvent:], skipping NSApp; 3 CGEventPostToPid to this process, through the window server.
static napi_value Post(napi_env env, napi_callback_info info) {
  size_t argc = 9;
  napi_value argv[9];
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  void *buf; size_t len;
  napi_get_buffer_info(env, argv[0], &buf, &len);
  double x, y, dy, phase, momentum, via, lines, dx = 0;
  if (argc >= 9) napi_get_value_double(env, argv[8], &dx);
  napi_get_value_double(env, argv[1], &x);
  napi_get_value_double(env, argv[2], &y);
  napi_get_value_double(env, argv[3], &dy);
  napi_get_value_double(env, argv[4], &phase);
  napi_get_value_double(env, argv[5], &momentum);
  napi_get_value_double(env, argv[6], &via);
  napi_get_value_double(env, argv[7], &lines);
  NSView *content = (__bridge NSView *)(*(void **)buf);
  NSWindow *win = content.window;
  NSPoint local = NSMakePoint(x, content.isFlipped ? y : content.bounds.size.height - y);
  NSPoint inWin = [content convertPoint:local toView:nil];
  NSPoint screen = [win convertPointToScreen:inWin];
  CGFloat top = NSScreen.screens.firstObject.frame.size.height;
  CGEventRef cg = CGEventCreateScrollWheelEvent2(NULL, lines == 1 ? kCGScrollEventUnitLine : kCGScrollEventUnitPixel, 2, (int32_t)dy, (int32_t)dx, 0);
  CGEventSetLocation(cg, CGPointMake(screen.x, top - screen.y));
  CGEventSetIntegerValueField(cg, kCGMouseEventWindowUnderMousePointer, win.windowNumber);
  CGEventSetIntegerValueField(cg, kCGMouseEventWindowUnderMousePointerThatCanHandleThisEvent, win.windowNumber);
  CGEventSetIntegerValueField(cg, kCGScrollWheelEventIsContinuous, lines == 1 ? 0 : 1);
  CGEventSetIntegerValueField(cg, kCGScrollWheelEventScrollPhase, (int64_t)phase);
  CGEventSetIntegerValueField(cg, kCGScrollWheelEventMomentumPhase, (int64_t)momentum);
  NSEvent *ev = [NSEvent eventWithCGEvent:cg];
  CFRelease(cg);
  // A made event names no window, so its locationInWindow is a screen point. AppKit's own conversion
  // gives it the window and the point in it, as the window server's events arrive.
  NSString *bound = @"cgfields";
  SEL relative = NSSelectorFromString(@"_eventRelativeToWindow:");
  if (ev.window != win && [ev respondsToSelector:relative]) {
    ev = ((NSEvent * (*)(id, SEL, NSWindow *))objc_msgSend)(ev, relative, win);
    bound = @"_eventRelativeToWindow:";
  }
  // What AppKit's own dispatch asks the frame view, for this point, while this event is current.
  NSView *frame = win.contentView.superview;
  NSString *hit = @"";
  NSString *how = @"none";
  if (via == 1) { [NSApp postEvent:ev atStart:YES]; how = @"postEvent"; }
  else if (via == 2) { [win sendEvent:ev]; how = @"NSWindow.sendEvent"; }
  else if (via == 3) {
    CGEventRef again = [[NSEvent eventWithCGEvent:ev.CGEvent] CGEvent];
    CGEventPostToPid(getpid(), again);
    how = CGPreflightPostEventAccess() ? @"CGEventPostToPid" : @"CGEventPostToPid(no access)";
  } else { [NSApp sendEvent:ev]; how = @"NSApp.sendEvent"; }
  hit = chain([frame hitTest:inWin]);
  NSDictionary *out = @{
    @"how" : how, @"bound" : bound, @"windowNumber" : @(ev.windowNumber), @"eventWindow" : @(ev.window == win), @"inWin" : @[ @(inWin.x), @(inWin.y) ], @"evInWin" : @[ @(ev.locationInWindow.x), @(ev.locationInWindow.y) ],
    @"dy" : @(ev.scrollingDeltaY), @"dx" : @(ev.scrollingDeltaX), @"precise" : @(ev.hasPreciseScrollingDeltas), @"phase" : @(ev.phase), @"momentum" : @(ev.momentumPhase),
    @"hitNow" : hit, @"ignoresMouse" : @(win.ignoresMouseEvents)
  };
  return str(env, json(out));
}

// hit(handle, x, y): the view chain the frame view's hit test returns at a point, with no event current.
static napi_value Hit(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  void *buf; size_t len;
  napi_get_buffer_info(env, argv[0], &buf, &len);
  double x, y;
  napi_get_value_double(env, argv[1], &x);
  napi_get_value_double(env, argv[2], &y);
  NSView *content = (__bridge NSView *)(*(void **)buf);
  NSPoint local = NSMakePoint(x, content.isFlipped ? y : content.bounds.size.height - y);
  NSPoint inWin = [content convertPoint:local toView:nil];
  return str(env, chain([content.window.contentView.superview hitTest:inWin]));
}

__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  struct { const char *name; napi_callback cb; } fns[] = { { "install", Install }, { "counts", Counts }, { "post", Post }, { "hit", Hit } };
  for (size_t i = 0; i < sizeof fns / sizeof fns[0]; i++) {
    napi_value f;
    napi_create_function(env, fns[i].name, (size_t)-1, fns[i].cb, NULL, &f);
    napi_set_named_property(env, exports, fns[i].name, f);
  }
  return exports;
}
