// Reads what InjectionLite prints and writes one JSON line per save to $HOT_RELOAD_EVENTS:
//
//   {"file":"Card.swift","ok":true,"at":1764800000123,"ms":840}
//   {"file":"Card.swift","ok":false,"at":…,"errors":["/…/Card.swift:12:9: error: …"]}
//   {"file":"Card.swift","ok":false,"at":…,"rebuild":true,"reason":"…"}
//
// plus {"ready":true,"at":…} once InjectionLite is watching. With the events file's folder among the
// watched ones, that line is also the change InjectionLite spends restarting its watcher. `at` is when
// the recompile began, in milliseconds since 1970, so wait.py can tell this save's line from an older
// one. The app's stdout still reaches wherever it went before: every line is passed on.
#import <Foundation/Foundation.h>
#include <poll.h>
#include <pthread.h>
#include <unistd.h>

static int original_stdout = -1;
static FILE *events;

static long long now_ms(void) {
    return (long long)([[NSDate date] timeIntervalSince1970] * 1000);
}

static void emit(NSDictionary *line) {
    NSData *json = [NSJSONSerialization dataWithJSONObject:line options:0 error:NULL];
    if (!json) return;
    fwrite(json.bytes, 1, json.length, events);
    fputc('\n', events);
    fflush(events);
}

typedef struct {
    NSString *file;
    long long at;
    BOOL compileFailed;
    BOOL nothingReplaced;
    NSMutableArray<NSString *> *errors;
} Save;

static void finish(Save *save, NSDictionary *outcome) {
    if (!save->file) return;
    NSMutableDictionary *line = [@{ @"file": save->file, @"at": @(save->at) } mutableCopy];
    [line addEntriesFromDictionary:outcome];
    emit(line);
    save->file = nil;
}

static void readLine(Save *save, NSString *line) {
    NSRange open = [line rangeOfString:@"🔄 ["], close = [line rangeOfString:@"] Recompiling"];
    if (open.location != NSNotFound && close.location != NSNotFound) {
        NSUInteger from = NSMaxRange(open);
        NSString *file = [line substringWithRange:NSMakeRange(from, close.location - from)];
        // A failed compile is retried once with a fresh read of the build log, announced the same way:
        // still the same save.
        if ([file isEqualToString:save->file]) return;
        // A save that never reported an outcome is still owed one.
        finish(save, @{ @"ok": @NO, @"reason": @"InjectionLite started on another file before this one finished" });
        save->file = file;
        save->at = now_ms();
        save->compileFailed = NO;
        save->nothingReplaced = NO;
        save->errors = [NSMutableArray array];
        return;
    }
    if ([line containsString:@"Watching for source changes"]) {
        emit(@{ @"ready": @YES, @"at": @(now_ms()) });
    } else if ([line containsString:@"❌ Compilation failed"]) {
        save->compileFailed = YES;
    } else if (save->compileFailed) {
        if ([line containsString:@": error: "]) [save->errors addObject:line];
    } else if ([line containsString:@"No symbols replaced"]) {
        save->nothingReplaced = YES;
    } else if ([line containsString:@"✅ Hot reload complete"]) {
        if (save->nothingReplaced) {
            finish(save, @{ @"ok": @NO, @"reason": @"nothing was replaced: is -Xlinker -interposable in the app's Debug Other Linker Flags?" });
        } else {
            finish(save, @{ @"ok": @YES, @"ms": @(now_ms() - save->at) });
        }
    } else if ([line containsString:@"Size of a type changed"] && [line containsString:@"blocked"]) {
        finish(save, @{ @"ok": @NO, @"rebuild": @YES, @"reason": @"a type's size changed (a stored property was added or removed)" });
    } else if ([line containsString:@"❌ Linking failed"]) {
        finish(save, @{ @"ok": @NO, @"reason": @"linking failed" });
    } else if ([line containsString:@"Logs dir not initialised"] || [line containsString:@"Log scanning failed"]
               || [line containsString:@"Valid object path not found"]) {
        finish(save, @{ @"ok": @NO, @"rebuild": @YES, @"reason": @"no build log knows how to compile this file: build once with xcodebuild, then save again" });
    }
}

static void *pump(void *arg) {
    int fd = (int)(intptr_t)arg;
    NSMutableData *pending = [NSMutableData data];
    Save save = { 0 };
    char buffer[16384];
    for (;;) {
        @autoreleasepool {
            // Compile errors arrive as one print with nothing after it, so a quiet pipe ends them.
            struct pollfd p = { .fd = fd, .events = POLLIN };
            if (poll(&p, 1, save.compileFailed && save.file ? 250 : -1) == 0) {
                finish(&save, @{ @"ok": @NO, @"reason": @"the file did not compile", @"errors": save.errors });
                save.compileFailed = NO;
                continue;
            }
            ssize_t n = read(fd, buffer, sizeof buffer);
            if (n <= 0) return NULL;
            write(original_stdout, buffer, (size_t)n);
            [pending appendBytes:buffer length:(NSUInteger)n];
            for (;;) {
                NSRange newline = [pending rangeOfData:[NSData dataWithBytes:"\n" length:1] options:0 range:NSMakeRange(0, pending.length)];
                if (newline.location == NSNotFound) break;
                NSString *line = [[NSString alloc] initWithData:[pending subdataWithRange:NSMakeRange(0, newline.location)] encoding:NSUTF8StringEncoding];
                [pending replaceBytesInRange:NSMakeRange(0, NSMaxRange(newline)) withBytes:NULL length:0];
                if (line) readLine(&save, line);
            }
        }
    }
}

__attribute__((constructor)) static void start(void) {
    const char *path = getenv("HOT_RELOAD_EVENTS");
    if (!path || !*path) return;
    events = fopen(path, "a");
    if (!events) return;
    int fds[2];
    if (pipe(fds) != 0) return;
    original_stdout = dup(STDOUT_FILENO);
    dup2(fds[1], STDOUT_FILENO);
    close(fds[1]);
    setvbuf(stdout, NULL, _IOLBF, 0);
    pthread_t thread;
    pthread_create(&thread, NULL, pump, (void *)(intptr_t)fds[0]);
    pthread_detach(thread);
}
