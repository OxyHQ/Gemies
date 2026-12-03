#import <React/RCTBridgeModule.h>
#import "BloomIsland-Swift.h"

@interface GemieExchange : NSObject <RCTBridgeModule>
@end

@implementation GemieExchange
RCT_EXPORT_MODULE()
+ (BOOL)requiresMainQueueSetup { return YES; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }

- (NSDictionary *)constantsToExport {
  [GemieExchangeBridge registerViewport];
  return @{@"viewportVersion": @1};
}

RCT_EXPORT_METHOD(setSelection:(NSString *)viewport ids:(NSArray<NSString *> *)ids) {
  [GemieExchangeBridge setSelectionIn:viewport ids:ids];
}

RCT_EXPORT_METHOD(registerAvatarLoop:(NSString *)viewport key:(NSString *)key tracks:(nullable NSString *)tracks) {
  [GemieExchangeBridge deliverTo:viewport key:key json:tracks];
}
@end
