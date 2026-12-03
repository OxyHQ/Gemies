#import <React/RCTBridgeModule.h>
#import "BloomIsland-Swift.h"

@interface GemieChatAttachments : NSObject <RCTBridgeModule>
@end

@implementation GemieChatAttachments
RCT_EXPORT_MODULE()
+ (BOOL)requiresMainQueueSetup { return YES; }
- (NSDictionary *)constantsToExport {
  [GemieLocationBridge registerLocation];
  [GemiePollBridge registerPoll];
  return @{@"locationVersion": @1, @"pollVersion": @1};
}
@end
