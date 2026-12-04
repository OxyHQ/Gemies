#import <React/RCTViewManager.h>
#import "BloomIsland-Swift.h"

@interface GemieAliaLauncherManager : RCTViewManager
@end

@implementation GemieAliaLauncherManager
RCT_EXPORT_MODULE(GemieAliaLauncher)
+ (BOOL)requiresMainQueueSetup { return YES; }
- (UIView *)view { return [[GemieAliaLauncherView alloc] initWithFrame:CGRectZero]; }

RCT_EXPORT_VIEW_PROPERTY(content, NSString)
RCT_EXPORT_VIEW_PROPERTY(spectrum, NSString)
RCT_EXPORT_VIEW_PROPERTY(level, NSNumber)
RCT_EXPORT_VIEW_PROPERTY(onAliaCompactSize, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onAliaSize, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onAliaRead, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onAliaHandoff, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onAliaPress, RCTDirectEventBlock)
@end
