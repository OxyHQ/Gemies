#import <React/RCTBridgeModule.h>
#import "BloomIsland-Swift.h"

@interface GemieDevicePanels : NSObject <RCTBridgeModule>
@end

@implementation GemieDevicePanels
RCT_EXPORT_MODULE()
+ (BOOL)requiresMainQueueSetup { return YES; }
- (NSDictionary *)constantsToExport {
  [GemieDeviceSettings registerPanels];
  return @{@"panelVersion": @1};
}
@end
