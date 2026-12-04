#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

/// Receives image representations explicitly delivered to one message editor by UIKit.
@interface GemieKeyboardImageReceiver : NSObject <UITextPasteDelegate>
+ (nullable instancetype)bindToEditor:(UIView *)editor receive:(void (^)(NSDictionary *))receive
                               reject:(void (^)(NSString *))reject;
- (void)unbind;
@end

NS_ASSUME_NONNULL_END
