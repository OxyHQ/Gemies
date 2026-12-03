#import <React/RCTBridgeModule.h>
#import "BloomIsland-Swift.h"

@interface GemieSkills : NSObject <RCTBridgeModule>
@end

@implementation GemieSkills
RCT_EXPORT_MODULE()
+ (BOOL)requiresMainQueueSetup { return YES; }
- (NSDictionary *)constantsToExport {
  [GemieSkillShelves registerView];
  return @{@"shelfVersion": @1};
}
@end
