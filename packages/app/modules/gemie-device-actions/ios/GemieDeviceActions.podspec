Pod::Spec.new do |s|
  s.name = 'GemieDeviceActions'
  s.version = '1.0.0'
  s.summary = 'Open the system dialer and message composer from a connected device'
  s.author = 'Oxy'
  s.homepage = 'https://gemies.ai'
  s.license = { :type => 'Proprietary' }
  s.source = { :git => 'https://github.com/OxyHQ/Gemies.git' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.source_files = '**/*.swift'
  s.frameworks = 'MessageUI'
  s.dependency 'ExpoModulesCore'
end
