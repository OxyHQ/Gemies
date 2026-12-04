#import <React/RCTEventEmitter.h>
#import <React/RCTBridgeModule.h>
#import "GemieKeyboardImageReceiver.h"

@interface GemieKeyboardContent : RCTEventEmitter
@end

@implementation GemieKeyboardContent {
  NSMutableDictionary<NSNumber *, GemieKeyboardImageReceiver *> *_receivers;
}
RCT_EXPORT_MODULE(BloomKeyboardContentV1)
- (instancetype)init { return [super initWithDisabledObservation]; }
+ (BOOL)requiresMainQueueSetup { return NO; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }
- (NSArray<NSString *> *)supportedEvents { return @[@"bloomKeyboardImage", @"bloomKeyboardImageError"]; }

RCT_EXPORT_METHOD(bind:(nonnull NSNumber *)editorTag receiver:(nonnull NSNumber *)receiverId) {
  if (!_receivers) _receivers = [NSMutableDictionary new];
  [_receivers[receiverId] unbind];
  UIView *editor = [self.viewRegistry_DEPRECATED viewForReactTag:editorTag];
  if (!editor) { [_receivers removeObjectForKey:receiverId]; return; }
  __weak GemieKeyboardContent *weakSelf = self;
  _receivers[receiverId] = [GemieKeyboardImageReceiver bindToEditor:editor receive:^(NSDictionary *image) {
    [weakSelf sendEventWithName:@"bloomKeyboardImage" body:@{@"receiverId":receiverId, @"image":image}];
  } reject:^(NSString *reason) {
    [weakSelf sendEventWithName:@"bloomKeyboardImageError" body:@{@"receiverId":receiverId, @"reason":reason}];
  }];
}

RCT_EXPORT_METHOD(unbind:(nonnull NSNumber *)receiverId) {
  [_receivers[receiverId] unbind];
  [_receivers removeObjectForKey:receiverId];
}

- (void)invalidate {
  dispatch_async(dispatch_get_main_queue(), ^{
    for (GemieKeyboardImageReceiver *receiver in self->_receivers.allValues) [receiver unbind];
    [self->_receivers removeAllObjects];
  });
  [super invalidate];
}
@end
