#import <React/RCTBridgeModule.h>
#import "BloomIsland-Swift.h"

@interface GemieSheetChrome : NSObject <RCTBridgeModule>
@end

@implementation GemieSheetChrome
RCT_EXPORT_MODULE()
+ (BOOL)requiresMainQueueSetup { return YES; }
- (NSDictionary *)constantsToExport {
  [GemieSheetTopToolbar registerTopToolbar];
  return @{@"topToolbarVersion": @1};
}
@end
