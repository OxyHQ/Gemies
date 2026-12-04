# Generate the SwiftPM package and its Fabric host before CocoaPods resolves source paths.
require 'pathname'
Pod::Executable.execute_command('node', [File.join(__dir__, 'generate.mjs')])
artifact = File.read(File.join(__dir__, 'build', 'artifact')).strip
host = File.join(__dir__, 'build', artifact, 'ReactNative')
require File.join(host, 'BloomIslandHost.rb')
bloom_island_podspec(host, __dir__, supporting_products: ['DevicesOverview', 'DeviceDetails', 'ProactiveSettings', 'PersonalizationSettings', 'GeneralSettings', 'LocalModelsSettings', 'ChatAttachments', 'AliaSheetHeaderActions', 'AliaNativeControl', 'AliaCaption']).tap do |s|
  s.source_files = [s.attributes_hash['source_files']].flatten + ['devices/*.{mm,swift}', 'attachments/*.{mm,swift}', 'keyboard/*.{h,m,mm}', 'sheet/*.{mm,swift}', 'launcher/*.{mm,swift}']
  s.ios.deployment_target = '16.4'
end
