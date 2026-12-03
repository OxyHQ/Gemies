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
  [GemieContactBridge registerContact];
  return @{@"locationVersion": @1, @"pollVersion": @1, @"contactVersion": @1,
           @"linkVersion": @([GemieLinkBridge registerLink] ? 1 : 0)};
}
@end
