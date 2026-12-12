# SDK-free core library + unit tests. The component itself builds with foo_starfetch.vcxproj.
cmake_minimum_required(VERSION 3.20)
project(starfetch_core LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

add_library(starfetch_core STATIC
    core/art_policy.cpp
    core/field_policy.cpp
    core/json.cpp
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
add_test(NAME starfetch_core_tests COMMAND starfetch_core_tests)
