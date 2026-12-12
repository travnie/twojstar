# SDK-free core library + unit tests. The component itself builds with foo_starfetch.vcxproj.
cmake_minimum_required(VERSION 3.20)
project(starfetch_core LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

add_library(starfetch_core STATIC
    core/art_policy.cpp
    core/field_policy.cpp
    core/json.cpp
    core/match.cpp
    core/sources.cpp
    core/tagging.cpp
    core/text.cpp
)
target_include_directories(starfetch_core PUBLIC core)

if(MSVC)
    target_compile_options(starfetch_core PRIVATE /W4 /WX /utf-8 /permissive-)
else()
    target_compile_options(starfetch_core PRIVATE -Wall -Wextra -Werror)
endif()

enable_testing()
add_executable(starfetch_core_tests tests/core_tests.cpp)
target_link_libraries(starfetch_core_tests PRIVATE starfetch_core)
if(MSVC)
    target_compile_options(starfetch_core_tests PRIVATE /W4 /WX /utf-8 /permissive-)
else()
    target_compile_options(starfetch_core_tests PRIVATE -Wall -Wextra -Werror)
endif()
target_compile_definitions(starfetch_core_tests PRIVATE
    STARFETCH_FIXTURES="${CMAKE_CURRENT_SOURCE_DIR}/tests/fixtures")
add_test(NAME starfetch_core_tests COMMAND starfetch_core_tests)

# Windows Imaging Component + WinHTTP layer.
if(WIN32)
    add_executable(starfetch_image_tests tests/image_tests.cpp win/image.cpp)
    target_link_libraries(starfetch_image_tests PRIVATE starfetch_core windowscodecs ole32)
    if(MSVC)
        target_compile_options(starfetch_image_tests PRIVATE /W4 /WX /utf-8 /permissive-)
    endif()
    add_test(NAME starfetch_image_tests COMMAND starfetch_image_tests)

    # Manual live probe of the real APIs; deliberately not a test.
    add_executable(starfetch_cover_probe tests/cover_probe.cpp win/cover.cpp win/http.cpp win/image.cpp win/lookup.cpp)
    target_link_libraries(starfetch_cover_probe PRIVATE starfetch_core winhttp windowscodecs ole32)
    if(MSVC)
        target_compile_options(starfetch_cover_probe PRIVATE /W4 /WX /utf-8 /permissive-)
    endif()
endif()
