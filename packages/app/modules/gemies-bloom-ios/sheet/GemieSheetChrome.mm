#import <React/RCTBridgeModule.h>
#import "BloomIsland-Swift.h"

@interface GemieSheetChrome : NSObject <RCTBridgeModule>
@end

@implementation GemieSheetChrome
RCT_EXPORT_MODULE()
+ (BOOL)requiresMainQueueSetup { return YES; }
- (NSDictionary *)constantsToExport {
  [GemieSheetHeader registerHeader];
  return @{@"headerVersion": @1};
}
@end
